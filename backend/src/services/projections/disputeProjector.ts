import type { ProjectionContext } from "./types";
import { numericField, requiredField, stringField } from "./types";

export function projectDispute(context: ProjectionContext, target: "Disputed" | "UnderReview" | "Resolved"): void {
  const { db, event, payload, invoiceId, timestamp } = context;
  const existing = db.prepare("SELECT id, status FROM projected_disputes WHERE invoice_id = ?").get(invoiceId) as
    | { id: string; status: string }
    | undefined;

  if (!existing) {
    if (target !== "Disputed") throw new Error(`Dispute for invoice ${invoiceId} must be created before ${event.type}`);
    db.prepare(`
      INSERT INTO projected_disputes (
        id, invoice_id, initiator, reason, status, created_at, contract_version,
        event_schema_version, indexed_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Disputed', ?, ?, ?, ?, ?)
    `).run(
      stringField(payload, "dispute_id", "id") ?? invoiceId,
      invoiceId,
      requiredField(payload, "created_by", "initiator"),
      stringField(payload, "reason") ?? "",
      numericField(payload, timestamp, "timestamp"),
      numericField(payload, 1, "contract_version"),
      numericField(payload, 1, "event_schema_version"),
      new Date(timestamp * 1000).toISOString(),
      new Date(timestamp * 1000).toISOString(),
    );
    return;
  }

  const allowed: Record<string, string[]> = { Disputed: ["UnderReview", "Resolved"], UnderReview: ["Resolved"], Resolved: [] };
  if (existing.status === target) return;
  if (!allowed[existing.status]?.includes(target)) {
    throw new Error(`Invalid dispute transition ${existing.status} -> ${target}`);
  }
  db.prepare(`
    UPDATE projected_disputes SET status = ?, updated_at = ?, indexed_at = ?,
      reviewed_by = COALESCE(?, reviewed_by), resolved_by = COALESCE(?, resolved_by),
      resolution = COALESCE(?, resolution), resolved_at = CASE WHEN ? = 'Resolved' THEN ? ELSE resolved_at END
    WHERE invoice_id = ?
  `).run(
    target,
    new Date(timestamp * 1000).toISOString(),
    new Date(timestamp * 1000).toISOString(),
    stringField(payload, "reviewed_by"),
    stringField(payload, "resolved_by", "admin"),
    stringField(payload, "resolution"),
    target,
    numericField(payload, timestamp, "timestamp"),
    invoiceId,
  );
}
