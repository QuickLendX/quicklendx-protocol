import Database from "better-sqlite3";
import { ensureRawEventsSchema } from "../services/rawEventStore";
import {
  ensureProjectionSchema,
  projectEvent,
  rebuildProjectionTables,
} from "../services/projections";
import type { ProjectionEvent } from "../services/projections/types";

const lifecycle: ProjectionEvent[] = [
  {
    id: "tx-1:0", txHash: "tx-1", eventIndex: 0, ledger: 1,
    type: "InvoiceUploaded", timestamp: 100,
    payload: { invoice_id: "invoice-1", business: "business-1", amount: "1000", currency: "USDC", due_date: 1000 },
  },
  {
    id: "tx-2:0", txHash: "tx-2", eventIndex: 0, ledger: 2,
    type: "InvoiceVerified", timestamp: 101,
    payload: { invoice_id: "invoice-1", business: "business-1" },
  },
  {
    id: "tx-3:0", txHash: "tx-3", eventIndex: 0, ledger: 3,
    type: "BidPlaced", timestamp: 102,
    payload: { invoice_id: "invoice-1", bid_id: "bid-1", investor: "investor-1", bid_amount: "900", expected_return: "1100", expiration_timestamp: 500 },
  },
  {
    id: "tx-4:0", txHash: "tx-4", eventIndex: 0, ledger: 4,
    type: "BidAccepted", timestamp: 103,
    payload: { invoice_id: "invoice-1", bid_id: "bid-1", investor: "investor-1", business: "business-1", bid_amount: "900", expected_return: "1100" },
  },
  {
    id: "tx-5:0", txHash: "tx-5", eventIndex: 0, ledger: 5,
    type: "EscrowCreated", timestamp: 104,
    payload: { invoice_id: "invoice-1", escrow_id: "escrow-1", investor: "investor-1", business: "business-1", amount: "900" },
  },
  {
    id: "tx-6:0", txHash: "tx-6", eventIndex: 0, ledger: 6,
    type: "DisputeCreated", timestamp: 105,
    payload: { invoice_id: "invoice-1", created_by: "investor-1", reason: "Payment issue" },
  },
  {
    id: "tx-7:0", txHash: "tx-7", eventIndex: 0, ledger: 7,
    type: "DisputeUnderReview", timestamp: 106,
    payload: { invoice_id: "invoice-1", reviewed_by: "admin-1" },
  },
  {
    id: "tx-8:0", txHash: "tx-8", eventIndex: 0, ledger: 8,
    type: "DisputeResolved", timestamp: 107,
    payload: { invoice_id: "invoice-1", resolved_by: "admin-1", resolution: "Resolved" },
  },
  {
    id: "tx-9:0", txHash: "tx-9", eventIndex: 0, ledger: 9,
    type: "InvoiceSettled", timestamp: 108,
    payload: { invoice_id: "invoice-1", business: "business-1", investor: "investor-1", investor_return: "1100" },
  },
];

describe("read-model projections", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    ensureRawEventsSchema(db as never);
    ensureProjectionSchema(db);
  });

  afterEach(() => db.close());

  it("projects a complete lifecycle and ignores duplicate event keys", () => {
    for (const event of lifecycle) projectEvent(db, event);
    projectEvent(db, lifecycle[0]);

    expect(db.prepare("SELECT status FROM invoices WHERE id = ?").get("invoice-1"))
      .toEqual({ status: "Paid" });
    expect(db.prepare("SELECT status FROM bids WHERE bid_id = ?").get("bid-1"))
      .toEqual({ status: "Accepted" });
    expect(db.prepare("SELECT status FROM settlements WHERE invoice_id = ?").get("invoice-1"))
      .toEqual({ status: "Paid" });
    expect(db.prepare("SELECT status FROM projected_disputes WHERE invoice_id = ?").get("invoice-1"))
      .toEqual({ status: "Resolved" });
    expect((db.prepare("SELECT COUNT(*) AS count FROM invoices").get() as { count: number }).count)
      .toBe(1);
  });

  it("quarantines out-of-order transitions without corrupting the aggregate", () => {
    projectEvent(db, lifecycle[0]);
    projectEvent(db, { ...lifecycle[3], txHash: "bad-tx", ledger: 4 });

    expect(db.prepare("SELECT status FROM invoices WHERE id = ?").get("invoice-1"))
      .toEqual({ status: "Pending" });
    expect(db.prepare("SELECT event_type FROM projection_quarantine WHERE tx_hash = ?").get("bad-tx"))
      .toEqual({ event_type: "BidAccepted" });
  });

  it("rebuilds the same read models from ordered raw events", () => {
    for (const event of lifecycle) {
      db.prepare(`
        INSERT INTO raw_events (id, tx_hash, event_index, ledger, type, payload, indexed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        event.id,
        event.txHash,
        event.eventIndex,
        event.ledger,
        event.type,
        JSON.stringify({ ...event.payload, timestamp: event.timestamp }),
        new Date((event.timestamp ?? 0) * 1000).toISOString(),
      );
    }

    expect(rebuildProjectionTables(db)).toBe(lifecycle.length);
    expect(db.prepare("SELECT status FROM invoices WHERE id = ?").get("invoice-1"))
      .toEqual({ status: "Paid" });
    expect(db.prepare("SELECT status FROM projected_disputes WHERE invoice_id = ?").get("invoice-1"))
      .toEqual({ status: "Resolved" });
  });
});
