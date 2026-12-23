import type { ProjectionContext } from "./types";
import { numericField, requiredField, stringField } from "./types";

const BID_TRANSITIONS: Record<string, string[]> = {
  Placed: ["Accepted", "Withdrawn", "Cancelled", "Expired"],
  Accepted: [],
  Withdrawn: [],
  Cancelled: [],
  Expired: [],
};

export function projectBidPlaced({ db, event, payload, invoiceId, timestamp }: ProjectionContext): void {
  const bidId = requiredField(payload, "bid_id", "id");
  const invoice = db.prepare("SELECT id, business FROM invoices WHERE id = ?").get(invoiceId) as
    | { id: string; business: string }
    | undefined;
  if (!invoice) throw new Error(`Invoice ${invoiceId} must be uploaded before BidPlaced`);

  db.prepare(`
    INSERT INTO bids (
      bid_id, invoice_id, investor, bid_amount, expected_return, timestamp,
      status, expiration_timestamp, created_at, updated_at, created_by,
      contract_version, event_schema_version, indexed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Placed', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, ?, ?)
    ON CONFLICT(bid_id) DO NOTHING
  `).run(
    bidId,
    invoiceId,
    requiredField(payload, "investor"),
    requiredField(payload, "bid_amount", "amount"),
    requiredField(payload, "expected_return", "investor_return"),
    numericField(payload, timestamp, "timestamp"),
    numericField(payload, timestamp, "expiration_timestamp"),
    stringField(payload, "created_by", "investor") ?? invoice.business,
    numericField(payload, 1, "contract_version"),
    numericField(payload, 1, "event_schema_version"),
    new Date(timestamp * 1000).toISOString(),
  );
}

export function projectBidTransition(context: ProjectionContext, target: string): void {
  const { db, event, payload, timestamp } = context;
  const bidId = requiredField(payload, "bid_id", "id");
  const row = db.prepare("SELECT status FROM bids WHERE bid_id = ?").get(bidId) as { status: string } | undefined;
  if (!row) throw new Error(`Bid ${bidId} must be placed before ${event.type}`);
  if (row.status === target) return;
  if (!BID_TRANSITIONS[row.status]?.includes(target)) {
    throw new Error(`Invalid bid transition ${row.status} -> ${target}`);
  }
  db.prepare("UPDATE bids SET status = ?, updated_at = ? WHERE bid_id = ?")
    .run(target, new Date(timestamp * 1000).toISOString(), bidId);
}
