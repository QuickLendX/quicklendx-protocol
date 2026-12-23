import { getDatabase } from "../lib/database";
import { Dispute, DisputeStatus } from "../types/contract";
import { ensureProjectionSchema } from "./projections";

export const disputeStore = {
  list(invoiceId?: string): Dispute[] {
    ensureProjectionSchema(getDatabase());
    const sql = invoiceId
      ? "SELECT * FROM disputes WHERE invoice_id = ? ORDER BY created_at DESC, id ASC"
      : "SELECT * FROM disputes ORDER BY created_at DESC, id ASC";
    const rows = (invoiceId
      ? getDatabase().prepare(sql).all(invoiceId)
      : getDatabase().prepare(sql).all()) as any[];
    return rows.map((row) => ({
      id: row.id,
      invoice_id: row.invoice_id,
      initiator: row.initiator,
      reason: row.reason,
      status: row.status as DisputeStatus,
      created_at: Number(row.created_at),
      resolved_at: row.resolved_at == null ? undefined : Number(row.resolved_at),
      contract_version: row.contract_version ?? 1,
      event_schema_version: row.event_schema_version ?? 1,
      indexed_at: row.indexed_at,
    }));
  },
};
