/**
 * Invoice activity timeline controller.
 *
 * GET /api/v1/invoices/:id/activity returns one ordered timeline covering the
 * invoice lifecycle, its bid history, and its settlement history — a single
 * call that previously required GET /invoices/:id, GET /bids?invoice_id=… and
 * GET /settlements?invoice_id=… with divergent pagination and cache rules.
 *
 * Entry shape: { type, at, actor, ref_id, data }, ordered by (at DESC, id ASC)
 * where `id` is a deterministic `${ref_id}#${type}` composite, and paginated
 * with the shared cursor utilities so ordering/stability semantics match every
 * other list endpoint.
 *
 * Tenant rules (mirroring the invoices / bids endpoints):
 *   - Anonymous callers get the public view: invoice and settlement entries in
 *     full, bid entries without per-investor amounts or investor identity.
 *   - The invoice owner (API key whose tenant owns the invoice) sees every bid
 *     entry with amounts and investor actors.
 *   - Any other authenticated tenant that has bid on the invoice sees the
 *     timeline scoped to their own bids only (same rule as GET /bids).
 *   - Any other authenticated tenant is indistinguishable from a missing
 *     invoice: 404 INVOICE_NOT_FOUND, never 403, so existence is not leaked.
 *
 * Cursor scope binds (invoice_id, view) where the view encodes the caller's
 * tenant, so a cursor issued for one tenant can never be replayed against a
 * different tenant's view or the public view.
 */

import { Request, Response, NextFunction } from "express";
import { Invoice, Bid, Settlement, BidStatus } from "../../types/contract";
import { applyCacheHeaders, CC_SHORT } from "../../middleware/cache-headers";
import { invoiceStore } from "../../services/invoiceStore";
import { bidStore } from "../../services/bidStore";
import { settlementOrchestrator } from "../../services/settlementOrchestrator";
import { MOCK_INVOICES } from "./invoices";
import { MOCK_BIDS } from "./bids";
import { MOCK_SETTLEMENTS } from "./settlements";
import {
  applyPagination,
  paginationScope,
  PaginationError,
  parsePaginationParams,
} from "../../utils/pagination";
import { assertInvoiceId } from "../../lib/entityId";

/** Authenticated timeline views must never enter a shared cache. */
const CC_PRIVATE = "private, max-age=10";

export interface TimelineEntry {
  /** Deterministic `${ref_id}#${type}` composite used as the cursor tiebreak. */
  id: string;
  /** Entry type, e.g. `bid.placed`, `settlement.paid`. */
  type: string;
  /** Event time in epoch seconds. */
  at: number;
  /** Acting tenant, or null when the actor is redacted for the public view. */
  actor: string | null;
  /** Identifier of the source record (invoice id, bid id, settlement id). */
  ref_id: string;
  /** Type-specific payload; amounts are omitted for anonymous bid entries. */
  data: Record<string, unknown>;
}

/** Coerce a record timestamp (number epoch-seconds or ISO string) to epoch seconds. */
function toEpochSeconds(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
  }
  return 0;
}

function entry(type: string, at: number, actor: string | null, refId: string, data: Record<string, unknown>): TimelineEntry {
  return { id: `${refId}#${type}`, type, at, actor, ref_id: refId, data };
}

function buildInvoiceEntries(invoice: Invoice): TimelineEntry[] {
  const created = toEpochSeconds(invoice.created_at);
  const updated = toEpochSeconds(invoice.updated_at);
  const entries: TimelineEntry[] = [
    entry("invoice.created", created, invoice.business, invoice.id, {
      status: invoice.status,
    }),
  ];
  // Only surface the status event when the record was actually updated after
  // creation, so a freshly created invoice yields exactly one entry.
  if (updated > created) {
    entries.push(
      entry("invoice.status", updated, invoice.business, invoice.id, {
        status: invoice.status,
      })
    );
  }
  return entries;
}

function buildBidEntries(bid: Bid, includePrivate: boolean): TimelineEntry[] {
  const placedAt = toEpochSeconds(bid.timestamp);
  const actor = includePrivate ? bid.investor : null;
  const placedData: Record<string, unknown> = { status: bid.status };
  if (includePrivate) {
    placedData.bid_amount = bid.bid_amount;
    placedData.expected_return = bid.expected_return;
  }
  const entries: TimelineEntry[] = [
    entry("bid.placed", placedAt, actor, bid.bid_id, placedData),
  ];
  // Bid lifecycle events beyond placement are derived from the persisted
  // status; the settlement/bid stores do not keep a transition history.
  if (bid.status && bid.status !== BidStatus.Placed) {
    const statusAt = Math.max(placedAt, toEpochSeconds(bid.expiration_timestamp));
    entries.push(
      entry(`bid.${bid.status.toLowerCase()}`, statusAt, actor, bid.bid_id, {
        status: bid.status,
      })
    );
  }
  return entries;
}

function buildSettlementEntries(settlement: Settlement): TimelineEntry[] {
  const at = toEpochSeconds(settlement.timestamp);
  const entries: TimelineEntry[] = [
    entry("settlement.recorded", at, settlement.payer, settlement.id, {
      amount: settlement.amount,
    }),
  ];
  if (settlement.status && settlement.status !== "Pending") {
    entries.push(
      entry(`settlement.${settlement.status.toLowerCase()}`, at, settlement.recipient, settlement.id, {
        amount: settlement.amount,
        status: settlement.status,
      })
    );
  }
  return entries;
}

/** Load the invoice, falling back to the legacy mock fixtures in test envs. */
function loadInvoice(id: string): Invoice | undefined {
  try {
    return invoiceStore.findInvoiceById(id);
  } catch (err: any) {
    const msg = err && err.message ? String(err.message) : "";
    if (process.env.NODE_ENV === "test" && /no such table/i.test(msg)) {
      return MOCK_INVOICES.find((inv) => inv.id === id) as Invoice | undefined;
    }
    throw err;
  }
}

/** Load every bid on the invoice (all statuses) with a mock fallback. */
async function loadBids(id: string): Promise<Bid[]> {
  try {
    return await bidStore.getAllBidsForInvoice(id);
  } catch (err: any) {
    const msg = err && err.message ? String(err.message) : "";
    if (process.env.NODE_ENV === "test" && /no such table|does not exist|relation/i.test(msg)) {
      return MOCK_BIDS.filter((bid) => bid && bid.invoice_id === id) as Bid[];
    }
    throw err;
  }
}

/** Load the invoice's settlements with a mock fallback. */
function loadSettlements(id: string): Settlement[] {
  try {
    return settlementOrchestrator.list({ invoice_id: id });
  } catch (err: any) {
    const msg = err && err.message ? String(err.message) : "";
    if (process.env.NODE_ENV === "test" && /no such table/i.test(msg)) {
      return MOCK_SETTLEMENTS.filter((s) => s && s.invoice_id === id) as unknown as Settlement[];
    }
    throw err;
  }
}

export const getInvoiceActivity = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    assertInvoiceId(id as string);

    const params = parsePaginationParams(req.query);

    const invoice = loadInvoice(id as string);
    if (!invoice) {
      return res.status(404).json({
        error: { message: "Invoice not found", code: "INVOICE_NOT_FOUND" },
      });
    }

    const tenant = req.apiKey?.created_by;
    const isOwner = tenant !== undefined && tenant === invoice.business;

    const allBids = await loadBids(id as string);

    // Tenant rules: the owner sees every bid; any other authenticated tenant
    // that has bid on the invoice is scoped to their own bids; any other
    // authenticated tenant gets a 404 indistinguishable from a missing invoice.
    let visibleBids: Bid[];
    if (isOwner || tenant === undefined) {
      visibleBids = allBids;
    } else if (allBids.some((bid) => bid.investor === tenant)) {
      visibleBids = allBids.filter((bid) => bid.investor === tenant);
    } else {
      return res.status(404).json({
        error: { message: "Invoice not found", code: "INVOICE_NOT_FOUND" },
      });
    }

    const includePrivate = tenant !== undefined;
    const view = isOwner ? "owner" : tenant !== undefined ? `investor:${tenant}` : "public";
    const scope = paginationScope({ invoice_id: id as string, view });

    const settlements = loadSettlements(id as string);

    const entries: TimelineEntry[] = [
      ...buildInvoiceEntries(invoice),
      ...visibleBids.flatMap((bid) => buildBidEntries(bid, includePrivate)),
      ...settlements.flatMap((s) => buildSettlementEntries(s)),
    ];

    // Optional types[] filter (validated by the query schema middleware).
    const rawTypes = (req.query as Record<string, unknown>).types;
    const requestedTypes = Array.isArray(rawTypes)
      ? (rawTypes as string[])
      : rawTypes !== undefined
        ? [rawTypes as string]
        : [];
    const filtered =
      requestedTypes.length > 0
        ? entries.filter((e) => requestedTypes.includes(e.type))
        : entries;

    const page = applyPagination(filtered, "at", params, scope);

    const body = {
      data: page.data,
      next_cursor: page.next_cursor,
      has_more: page.has_more,
    };

    const cacheControl = tenant !== undefined ? CC_PRIVATE : CC_SHORT;
    if (applyCacheHeaders(req, res, { cacheControl, body })) {
      res.status(304).end();
      return;
    }
    res.json(body);
  } catch (error) {
    if (error instanceof PaginationError) {
      return res.status(400).json({
        error: { message: error.message, code: "INVALID_PAGINATION" },
      });
    }
    next(error);
  }
};
