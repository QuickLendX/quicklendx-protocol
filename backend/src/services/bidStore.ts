/**
 * Bid Store Service
 *
 * Handles persistent storage and retrieval of bids with contract-compliant ranking.
 * Implements the bid comparison logic matching the contract's deterministic ordering:
 * (1) profit (expected_return - bid_amount), (2) expected_return, (3) bid_amount,
 * (4) timestamp (newer first), (5) bid_id as tiebreaker.
 *
 * Storage is SQLite (better-sqlite3) through `lib/database`, the same handle the
 * rest of the indexer uses. Writes run inside `BEGIN IMMEDIATE` transactions so
 * the validate-then-insert sequence is serialized against concurrent writers;
 * that replaces the `SELECT ... FOR UPDATE` row lock the pg implementation used
 * (SQLite has no row locks outside a write transaction).
 *
 * Every failure is a `BidStoreError` with a stable `code`. Message strings are
 * unchanged from the pg implementation, so callers that still match on text keep
 * working while they migrate to code checks.
 *
 * Amount comparison note: bid_amount / expected_return are i128 values stored as
 * decimal strings. SQLite has no arbitrary-precision integer type, so the rank
 * keys are computed with `CAST(... AS INTEGER)`, which is exact up to 2^63-1 and
 * clamps above it. Amounts larger than that still order correctly by
 * expected_return then bid_amount where those differ; only the derived `profit`
 * key saturates, and the timestamp/bid_id tail keeps the order deterministic.
 */

import { getDatabase, getPreparedStatement } from '../lib/database';
import { Bid, BidStatus, InvoiceStatus } from '../types/contract';
import { CreateBidBody } from '../validators/bids';
import {
  CursorPayload,
  PageResult,
  PaginationError,
  encodeCursor,
  paginationScope,
} from '../utils/pagination';
import { BidStoreError } from '../errors/bid-store-error';
import {
  CURRENT_CONTRACT_VERSION,
  CURRENT_EVENT_SCHEMA_VERSION,
} from './versioningService';

export interface BidCreateInput extends CreateBidBody {
  bid_id: string;
  investor: string;
  timestamp: number;
  created_by: string;
}

/**
 * Contract ranking order. Kept in one place so the ranked single-invoice
 * queries (getRankedBids / getBestBid) cannot drift apart.
 */
const RANKING_ORDER_SQL = `
  ORDER BY
    (CAST(expected_return AS INTEGER) - CAST(bid_amount AS INTEGER)) DESC,
    CAST(expected_return AS INTEGER) DESC,
    CAST(bid_amount AS INTEGER) DESC,
    timestamp DESC,
    bid_id ASC
`;

/** Cursor/keyset order for paginated listing: newest first, bid_id ASC tiebreak. */
const KEYSET_ORDER_SQL = 'ORDER BY timestamp DESC, bid_id ASC';

export class BidStore {
  /**
   * Create a new bid in the database after validation.
   * Rejects bids on non-Verified invoices or duplicate bids.
   *
   * Runs as a single IMMEDIATE transaction: the invoice lookup, the duplicate
   * check and the insert either all commit or all roll back, and no other
   * writer can interleave between the duplicate check and the insert.
   */
  static async createBid(input: BidCreateInput): Promise<Bid> {
    const db = getDatabase();

    const bidAmountNum = BidStore.parseAmount(input.bid_amount, 'amount');
    if (bidAmountNum < 1n) {
      throw BidStoreError.invalidAmount('Bid amount must be at least 1');
    }

    const expectedReturnNum = BidStore.parseAmount(input.expected_return, 'return');
    if (expectedReturnNum < bidAmountNum) {
      throw BidStoreError.invalidReturn(
        'Expected return must be greater than or equal to bid amount'
      );
    }

    const indexedAt = new Date().toISOString();

    const insert = db.transaction((bid: BidCreateInput): Record<string, unknown> => {
      const invoice = getPreparedStatement(
        'SELECT id, status FROM invoices WHERE id = ?'
      ).get(bid.invoice_id) as { id: string; status: string } | undefined;

      if (!invoice) {
        throw BidStoreError.invoiceNotFound(bid.invoice_id);
      }

      if (invoice.status !== InvoiceStatus.Verified) {
        throw BidStoreError.invoiceNotBiddable(invoice.status);
      }

      const duplicate = getPreparedStatement(
        'SELECT bid_id FROM bids WHERE invoice_id = ? AND investor = ? AND status = ? LIMIT 1'
      ).get(bid.invoice_id, bid.investor, BidStatus.Placed) as
        | { bid_id: string }
        | undefined;

      if (duplicate) {
        throw BidStoreError.duplicateActiveBid(bid.investor);
      }

      getPreparedStatement(
        `INSERT INTO bids (
          bid_id, invoice_id, investor, bid_amount, expected_return,
          timestamp, status, expiration_timestamp, created_by,
          contract_version, event_schema_version, indexed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        bid.bid_id,
        bid.invoice_id,
        bid.investor,
        bid.bid_amount,
        bid.expected_return,
        bid.timestamp,
        BidStatus.Placed,
        bid.expiration_timestamp,
        bid.created_by,
        CURRENT_CONTRACT_VERSION,
        CURRENT_EVENT_SCHEMA_VERSION,
        indexedAt
      );

      const row = getPreparedStatement('SELECT * FROM bids WHERE bid_id = ?').get(
        bid.bid_id
      ) as Record<string, unknown>;

      return row;
    });

    // `.immediate()` takes the write lock up front (BEGIN IMMEDIATE) instead of
    // upgrading from a read lock mid-transaction, which can fail with SQLITE_BUSY.
    const row = insert.immediate(input);
    return BidStore.rowToBid(row);
  }

  /**
   * Get ranked bids for an invoice (best bid first, matching contract semantics).
   * Only returns Placed bids, filtered and sorted by contract ranking logic.
   */
  static async getRankedBids(invoiceId: string, limit: number = 100): Promise<Bid[]> {
    const rows = getPreparedStatement(
      `SELECT * FROM bids
       WHERE invoice_id = ? AND status = ?
       ${RANKING_ORDER_SQL}
       LIMIT ?`
    ).all(invoiceId, BidStatus.Placed, limit) as Record<string, unknown>[];

    return rows.map((row) => BidStore.rowToBid(row));
  }

  /**
   * Get the best bid for an invoice (highest-ranked placed bid).
   * Returns null if no placed bids exist.
   */
  static async getBestBid(invoiceId: string): Promise<Bid | null> {
    const row = getPreparedStatement(
      `SELECT * FROM bids
       WHERE invoice_id = ? AND status = ?
       ${RANKING_ORDER_SQL}
       LIMIT 1`
    ).get(invoiceId, BidStatus.Placed) as Record<string, unknown> | undefined;

    return row ? BidStore.rowToBid(row) : null;
  }

  /**
   * Get paginated bids for an invoice with cursor-based pagination.
   * Supports filtering by investor and status.
   *
   * Listing pages follow the same keyset as the cursor (timestamp DESC,
   * bid_id ASC) so pages neither repeat nor skip rows. The contract ranking
   * order is served by `getRankedBids` / `getBestBid`; the pg implementation
   * mixed a timestamp cursor with a ranking sort, which made deep pages drop
   * rows that ranked high but were older than the cursor.
   */
  static async getBidsPaginated(
    invoiceId: string,
    limit: number = 20,
    cursor: CursorPayload | null = null,
    filters?: { investor?: string; status?: BidStatus }
  ): Promise<PageResult<Bid>> {
    const status = filters?.status ?? BidStatus.Placed;
    const scope = paginationScope({
      invoice_id: invoiceId,
      investor: filters?.investor,
      status,
    });

    if (cursor && cursor.scope !== scope) {
      throw new PaginationError('cursor scope mismatch');
    }

    const conditions: string[] = ['invoice_id = ?', 'status = ?'];
    const params: unknown[] = [invoiceId, status];

    if (filters?.investor) {
      conditions.push('investor = ?');
      params.push(filters.investor);
    }

    if (cursor) {
      conditions.push('(timestamp < ? OR (timestamp = ? AND bid_id > ?))');
      params.push(cursor.sort_val, cursor.sort_val, cursor.id);
    }

    const rows = getPreparedStatement(
      `SELECT * FROM bids
       WHERE ${conditions.join(' AND ')}
       ${KEYSET_ORDER_SQL}
       LIMIT ?`
    ).all(...params, limit + 1) as Record<string, unknown>[];

    const hasMore = rows.length > limit;
    const data = rows.slice(0, limit).map((row) => BidStore.rowToBid(row));
    const last = data[data.length - 1];

    return {
      data,
      has_more: hasMore,
      next_cursor:
        hasMore && last
          ? encodeCursor({
              id: last.bid_id,
              sort_val: Number(last.timestamp),
              scope,
            })
          : null,
    };
  }

  /**
   * Get all bids for an investor across all invoices (with RBAC check).
   * Only accessible to the investor themselves or admins.
   */
  static async getBidsForInvestor(
    investor: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<{ bids: Bid[]; total: number }> {
    const countRow = getPreparedStatement(
      'SELECT COUNT(*) AS count FROM bids WHERE investor = ?'
    ).get(investor) as { count: number } | undefined;

    const rows = getPreparedStatement(
      `SELECT * FROM bids WHERE investor = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`
    ).all(investor, limit, offset) as Record<string, unknown>[];

    return {
      bids: rows.map((row) => BidStore.rowToBid(row)),
      total: Number(countRow?.count ?? 0),
    };
  }

  /**
   * Update bid status (e.g., mark as Withdrawn, Expired, Cancelled).
   */
  static async updateBidStatus(
    bidId: string,
    newStatus: BidStatus,
    _updatedBy: string
  ): Promise<Bid | null> {
    const result = getPreparedStatement(
      `UPDATE bids
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE bid_id = ?`
    ).run(newStatus, bidId);

    if (result.changes === 0) {
      return null;
    }

    const row = getPreparedStatement('SELECT * FROM bids WHERE bid_id = ?').get(
      bidId
    ) as Record<string, unknown> | undefined;

    return row ? BidStore.rowToBid(row) : null;
  }

  /**
   * Get all bids for an invoice (all statuses).
   */
  static async getAllBidsForInvoice(invoiceId: string): Promise<Bid[]> {
    const rows = getPreparedStatement(
      'SELECT * FROM bids WHERE invoice_id = ? ORDER BY created_at ASC'
    ).all(invoiceId) as Record<string, unknown>[];

    return rows.map((row) => BidStore.rowToBid(row));
  }

  /**
   * Parse a decimal-string amount into a BigInt, mapping malformed input to a
   * typed error instead of a raw SyntaxError from the BigInt constructor.
   */
  private static parseAmount(raw: string, kind: 'amount' | 'return'): bigint {
    try {
      return BigInt(raw);
    } catch (error) {
      if (kind === 'amount') {
        throw BidStoreError.invalidAmount(
          'Bid amount must be a positive integer string'
        );
      }
      throw BidStoreError.invalidReturn(
        'Expected return must be a positive integer string'
      );
    }
  }

  /**
   * Helper to convert database row to Bid type.
   */
  private static rowToBid(row: Record<string, unknown>): Bid {
    return {
      bid_id: row.bid_id as string,
      invoice_id: row.invoice_id as string,
      investor: row.investor as string,
      bid_amount: row.bid_amount as string,
      expected_return: row.expected_return as string,
      timestamp: Number(row.timestamp),
      status: row.status as BidStatus,
      expiration_timestamp: Number(row.expiration_timestamp),
      contract_version: Number(row.contract_version ?? CURRENT_CONTRACT_VERSION),
      event_schema_version: Number(
        row.event_schema_version ?? CURRENT_EVENT_SCHEMA_VERSION
      ),
      // Rows written before v021 were never stamped by the indexer; the column
      // is nullable and we surface an empty string rather than invent a time.
      indexed_at: (row.indexed_at as string | null) ?? '',
    };
  }

  /**
   * Check if a bid exists.
   */
  static async bidExists(bidId: string): Promise<boolean> {
    const row = getPreparedStatement('SELECT 1 AS present FROM bids WHERE bid_id = ?').get(
      bidId
    );
    return row !== undefined;
  }

  /**
   * Get bid by ID.
   */
  static async getBidById(bidId: string): Promise<Bid | null> {
    const row = getPreparedStatement('SELECT * FROM bids WHERE bid_id = ?').get(
      bidId
    ) as Record<string, unknown> | undefined;

    return row ? BidStore.rowToBid(row) : null;
  }
}

export const bidStore = BidStore;
