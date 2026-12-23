import type { ProjectionContext } from "./types";
import { numericField, requiredField, stringField } from "./types";

const TRANSITIONS: Record<string, string[]> = {
  Pending: ["Verified", "Cancelled"],
  Verified: ["Funded", "Cancelled"],
  Funded: ["Paid", "Defaulted"],
  Paid: [],
  Defaulted: [],
  Cancelled: [],
};

export function projectInvoiceUpload({ db, event, payload, invoiceId, timestamp }: ProjectionContext): void {
  const existing = db.prepare("SELECT id FROM invoices WHERE id = ?").get(invoiceId);
  if (existing) return;

  const business = requiredField(payload, "business", "business_id");
  const amount = requiredField(payload, "amount", "face_value");
  const now = timestamp;
  db.prepare(`
    INSERT INTO invoices (
      id, business, amount, currency, due_date, status, description, category,
      tags, metadata, created_at, updated_at, contract_version,
      event_schema_version, indexed_at
    ) VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, '[]', '{}', ?, ?, ?, ?, ?)
  `).run(
    invoiceId,
    business,
    amount,
    stringField(payload, "currency") ?? "",
    numericField(payload, 0, "due_date"),
    stringField(payload, "description") ?? "",
    stringField(payload, "category") ?? "Other",
    now,
    now,
    numericField(payload, 1, "contract_version"),
    numericField(payload, 1, "event_schema_version"),
    new Date(timestamp * 1000).toISOString(),
  );
}

export function projectInvoiceTransition(
  context: ProjectionContext,
  target: "Verified" | "Funded" | "Paid" | "Defaulted" | "Cancelled",
): void {
  const { db, event, invoiceId, timestamp } = context;
  const row = db.prepare("SELECT status FROM invoices WHERE id = ?").get(invoiceId) as { status: string } | undefined;
  if (!row) throw new Error(`Invoice ${invoiceId} must be uploaded before ${event.type}`);
  if (row.status === target) return;
  if (!TRANSITIONS[row.status]?.includes(target)) {
    throw new Error(`Invalid invoice transition ${row.status} -> ${target}`);
  }
  db.prepare("UPDATE invoices SET status = ?, updated_at = ?, indexed_at = ? WHERE id = ?")
    .run(target, timestamp, new Date(timestamp * 1000).toISOString(), invoiceId);
}
