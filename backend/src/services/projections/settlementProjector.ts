import type { ProjectionContext } from "./types";
import { numericField, requiredField, stringField } from "./types";

export function projectSettlementStart(context: ProjectionContext): void {
  const { db, event, payload, invoiceId, timestamp } = context;
  const invoice = db.prepare("SELECT business FROM invoices WHERE id = ?").get(invoiceId) as { business: string } | undefined;
  if (!invoice) throw new Error(`Invoice ${invoiceId} must exist before settlement`);
  const existing = db.prepare("SELECT id, status FROM settlements WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(invoiceId) as { id: string; status: string } | undefined;
  if (existing) {
    if (existing.status === "Pending") {
      db.prepare("UPDATE settlements SET status = 'Processing', updated_at = ?, event_id = ? WHERE id = ?")
        .run(new Date(timestamp * 1000).toISOString(), event.id, existing.id);
    } else if (existing.status !== "Processing") {
      throw new Error(`Cannot start settlement while status is ${existing.status}`);
    }
    return;
  }

  const escrowAmount = stringField(payload, "amount", "bid_amount");
  const eventId = event.id || `${event.txHash}:${event.eventIndex}`;
  db.prepare(`
    INSERT INTO settlements (
      id, invoice_id, amount, payer, recipient, timestamp, status,
      contract_version, event_schema_version, indexed_at, created_at, updated_at, event_id
    ) VALUES (?, ?, ?, ?, ?, ?, 'Pending', 1, 1, ?, ?, ?, ?)
  `).run(
    stringField(payload, "escrow_id", "settlement_id") ?? eventId,
    invoiceId,
    escrowAmount ?? requiredField(payload, "amount"),
    stringField(payload, "investor", "payer") ?? "",
    stringField(payload, "business", "recipient") ?? invoice.business,
    numericField(payload, timestamp, "timestamp"),
    new Date(timestamp * 1000).toISOString(),
    new Date(timestamp * 1000).toISOString(),
    new Date(timestamp * 1000).toISOString(),
    eventId,
  );
}

export function projectPaymentRecorded(context: ProjectionContext): void {
  const { db, event, payload, invoiceId, timestamp } = context;
  const invoice = db.prepare("SELECT business FROM invoices WHERE id = ?").get(invoiceId) as { business: string } | undefined;
  if (!invoice) throw new Error(`Invoice ${invoiceId} must exist before ${event.type}`);
  const existing = db.prepare("SELECT id, status FROM settlements WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(invoiceId) as { id: string; status: string } | undefined;
  if (existing) {
    if (existing.status === "Pending") {
      db.prepare("UPDATE settlements SET status = 'Processing', amount = ?, payer = ?, timestamp = ?, updated_at = ?, event_id = ? WHERE id = ?")
        .run(
          requiredField(payload, "amount", "payment_amount"),
          stringField(payload, "payer") ?? "",
          numericField(payload, timestamp, "timestamp"),
          new Date(timestamp * 1000).toISOString(),
          event.id,
          existing.id,
        );
    } else if (existing.status === "Processing") {
      db.prepare("UPDATE settlements SET amount = ?, payer = ?, timestamp = ?, updated_at = ?, event_id = ? WHERE id = ?")
        .run(
          requiredField(payload, "amount", "payment_amount"),
          stringField(payload, "payer") ?? "",
          numericField(payload, timestamp, "timestamp"),
          new Date(timestamp * 1000).toISOString(),
          event.id,
          existing.id,
        );
    } else if (existing.status !== "Paid") {
      throw new Error(`Cannot record payment while settlement status is ${existing.status}`);
    }
    return;
  }
  db.prepare(`
    INSERT INTO settlements (
      id, invoice_id, amount, payer, recipient, timestamp, status,
      contract_version, event_schema_version, indexed_at, created_at, updated_at, event_id
    ) VALUES (?, ?, ?, ?, ?, ?, 'Processing', 1, 1, ?, ?, ?, ?)
  `).run(
    event.id,
    invoiceId,
    requiredField(payload, "amount", "payment_amount"),
    stringField(payload, "payer") ?? "",
    invoice.business,
    numericField(payload, timestamp, "timestamp"),
    new Date(timestamp * 1000).toISOString(),
    new Date(timestamp * 1000).toISOString(),
    new Date(timestamp * 1000).toISOString(),
    event.id,
  );
}

export function projectSettlementTerminal(context: ProjectionContext, target: "Paid" | "Defaulted"): void {
  const { db, event, payload, invoiceId, timestamp } = context;
  const row = db.prepare("SELECT id, status FROM settlements WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(invoiceId) as { id: string; status: string } | undefined;
  if (!row) throw new Error(`Settlement for invoice ${invoiceId} must be created before ${event.type}`);
  if (row.status === target) return;
  if (row.status !== "Processing") throw new Error(`Invalid settlement transition ${row.status} -> ${target}`);
  const amount = stringField(payload, "amount", "investor_return");
  db.prepare(`
    UPDATE settlements SET status = ?, timestamp = ?, updated_at = ?, event_id = ?,
      amount = COALESCE(?, amount)
    WHERE id = ?
  `).run(target, numericField(payload, timestamp, "timestamp"), new Date(timestamp * 1000).toISOString(),
    event.id, amount ?? null, row.id);
}
