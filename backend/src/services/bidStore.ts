/**
 * SQLite-backed bid store. Bids share the transactional database with the
 * indexer so projected chain events and API reads use one read model.
 */
import { getDatabase } from "../lib/database";
import { Bid, BidStatus, InvoiceStatus } from "../types/contract";
import { CreateBidBody } from "../validators/bids";
import { PageResult, CursorPayload, encodeCursor } from "../utils/pagination";

export interface BidCreateInput extends CreateBidBody {
  bid_id: string;
  investor: string;
  timestamp: number;
  created_by: string;
}

function rowToBid(row: any): Bid {
  return {
    bid_id: row.bid_id,
    invoice_id: row.invoice_id,
    investor: row.investor,
    bid_amount: row.bid_amount,
    expected_return: row.expected_return,
    timestamp: Number(row.timestamp),
    status: row.status as BidStatus,
    expiration_timestamp: Number(row.expiration_timestamp),
    contract_version: row.contract_version ?? 1,
    event_schema_version: row.event_schema_version ?? 1,
    indexed_at: row.indexed_at ?? new Date(row.updated_at ?? Date.now()).toISOString(),
  };
}

export class BidStore {
  static async createBid(input: BidCreateInput): Promise<Bid> {
    const db = getDatabase();
    const create = db.transaction(() => {
      const invoice = db.prepare("SELECT id, status FROM invoices WHERE id = ?").get(input.invoice_id) as
        | { id: string; status: string }
        | undefined;
      if (!invoice) throw new Error(`Invoice not found: ${input.invoice_id}`);
      if (invoice.status !== InvoiceStatus.Verified) {
        throw new Error(`Cannot place bid on invoice with status ${invoice.status}. Only Verified invoices accept bids.`);
      }
      const duplicate = db.prepare("SELECT bid_id FROM bids WHERE invoice_id = ? AND investor = ? AND status = ?")
        .get(input.invoice_id, input.investor, BidStatus.Placed);
      if (duplicate) throw new Error(`Investor ${input.investor} already has an active bid on this invoice`);
      if (BigInt(input.bid_amount) < 1n) throw new Error("Bid amount must be at least 1");
      if (BigInt(input.expected_return) < BigInt(input.bid_amount)) {
        throw new Error("Expected return must be greater than or equal to bid amount");
      }
      db.prepare(`
        INSERT INTO bids (
          bid_id, invoice_id, investor, bid_amount, expected_return, timestamp,
          status, expiration_timestamp, created_at, updated_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
      `).run(
        input.bid_id, input.invoice_id, input.investor, input.bid_amount,
        input.expected_return, input.timestamp, BidStatus.Placed,
        input.expiration_timestamp, input.created_by,
      );
      return rowToBid(db.prepare("SELECT * FROM bids WHERE bid_id = ?").get(input.bid_id));
    });
    return create();
  }

  static async getRankedBids(invoiceId: string, limit = 100): Promise<Bid[]> {
    const rows = getDatabase().prepare(`
      SELECT * FROM bids WHERE invoice_id = ? AND status = ?
      ORDER BY (CAST(expected_return AS NUMERIC) - CAST(bid_amount AS NUMERIC)) DESC,
        CAST(expected_return AS NUMERIC) DESC, CAST(bid_amount AS NUMERIC) DESC,
        timestamp DESC, bid_id ASC LIMIT ?
    `).all(invoiceId, BidStatus.Placed, limit) as any[];
    return rows.map(rowToBid);
  }

  static async getBestBid(invoiceId: string): Promise<Bid | null> {
    return (await this.getRankedBids(invoiceId, 1))[0] ?? null;
  }

  static async getBidsPaginated(
    invoiceId: string,
    limit = 20,
    cursor: CursorPayload | null = null,
    filters?: { investor?: string; status?: BidStatus },
  ): Promise<PageResult<Bid>> {
    const clauses = ["invoice_id = ?"];
    const params: unknown[] = [invoiceId];
    if (filters?.investor) {
      clauses.push("investor = ?");
      params.push(filters.investor);
    }
    clauses.push("status = ?");
    params.push(filters?.status ?? BidStatus.Placed);
    if (cursor) {
      clauses.push("(timestamp < ? OR (timestamp = ? AND bid_id > ?))");
      params.push(cursor.sort_val, cursor.sort_val, cursor.id);
    }
    const rows = getDatabase().prepare(`
      SELECT * FROM bids WHERE ${clauses.join(" AND ")}
      ORDER BY (CAST(expected_return AS NUMERIC) - CAST(bid_amount AS NUMERIC)) DESC,
        CAST(expected_return AS NUMERIC) DESC, CAST(bid_amount AS NUMERIC) DESC,
        timestamp DESC, bid_id ASC LIMIT ?
    `).all(...params, limit + 1) as any[];
    const has_more = rows.length > limit;
    const data = rows.slice(0, limit).map(rowToBid);
    const last = data[data.length - 1];
    return {
      data,
      has_more,
      next_cursor: has_more && last
        ? encodeCursor({ id: last.bid_id, sort_val: last.timestamp })
        : null,
    };
  }

  static async getBidsForInvestor(
    investor: string,
    limit = 50,
    offset = 0,
  ): Promise<{ bids: Bid[]; total: number }> {
    const db = getDatabase();
    const total = (db.prepare("SELECT COUNT(*) AS count FROM bids WHERE investor = ?").get(investor) as { count: number }).count;
    const rows = db.prepare("SELECT * FROM bids WHERE investor = ? ORDER BY created_at DESC LIMIT ? OFFSET ?")
      .all(investor, limit, offset) as any[];
    return { bids: rows.map(rowToBid), total };
  }

  static async updateBidStatus(bidId: string, newStatus: BidStatus, _updatedBy: string): Promise<Bid | null> {
    const db = getDatabase();
    const result = db.prepare("UPDATE bids SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE bid_id = ?")
      .run(newStatus, bidId);
    const row = result.changes ? db.prepare("SELECT * FROM bids WHERE bid_id = ?").get(bidId) : undefined;
    return row ? rowToBid(row) : null;
  }

  static async getAllBidsForInvoice(invoiceId: string): Promise<Bid[]> {
    const rows = getDatabase().prepare("SELECT * FROM bids WHERE invoice_id = ? ORDER BY created_at ASC")
      .all(invoiceId) as any[];
    return rows.map(rowToBid);
  }

  static async bidExists(bidId: string): Promise<boolean> {
    return Boolean(getDatabase().prepare("SELECT 1 FROM bids WHERE bid_id = ?").get(bidId));
  }

  static async getBidById(bidId: string): Promise<Bid | null> {
    const row = getDatabase().prepare("SELECT * FROM bids WHERE bid_id = ?").get(bidId);
    return row ? rowToBid(row) : null;
  }
}

export const bidStore = BidStore;
