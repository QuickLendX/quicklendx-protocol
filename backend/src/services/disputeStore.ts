import crypto from "crypto";
import { getDatabase, getPreparedStatement } from "../lib/database";
import { Dispute, DisputeStatus as ChainDisputeStatus } from "../types/contract";
import { ensureProjectionSchema } from "./projections";
import { CursorPayload, PageResult, PaginationError, encodeCursor, paginationScope } from "../utils/pagination";

export type DisputeStatus = "pending" | "under_review" | "resolved" | "escalated";

export interface DisputeRecord {
  id: string;
  invoice_id: string;
  initiator: string;
  reason: string;
  status: DisputeStatus;
  response_deadline: number;
  created_at: number;
  updated_at: number;
  contract_dispute_id: string | null;
  source: string;
}

export interface DisputeEvidenceRecord {
  id: string;
  dispute_id: string;
  uploader: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  storage_key: string;
  created_at: number;
}

export interface DisputeResponseRecord {
  id: string;
  dispute_id: string;
  responder: string;
  message: string;
  created_at: number;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function mapDispute(row: any): DisputeRecord {
  return {
    id: row.id,
    invoice_id: row.invoice_id,
    initiator: row.initiator,
    reason: row.reason,
    status: row.status as DisputeStatus,
    response_deadline: Number(row.response_deadline),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    contract_dispute_id: row.contract_dispute_id ?? null,
    source: row.source ?? "api",
  };
}

function mapEvidence(row: any): DisputeEvidenceRecord {
  return {
    id: row.id,
    dispute_id: row.dispute_id,
    uploader: row.uploader,
    file_name: row.file_name,
    mime_type: row.mime_type,
    size_bytes: Number(row.size_bytes),
    sha256: row.sha256,
    storage_key: row.storage_key,
    created_at: Number(row.created_at),
  };
}

function mapResponse(row: any): DisputeResponseRecord {
  return {
    id: row.id,
    dispute_id: row.dispute_id,
    responder: row.responder,
    message: row.message,
    created_at: Number(row.created_at),
  };
}

export const disputeStore = {
  /** Projected on-chain disputes, newest first. */
  list(invoiceId?: string): Dispute[] {
    ensureProjectionSchema(getDatabase());
    const sql = invoiceId
      ? "SELECT * FROM projected_disputes WHERE invoice_id = ? ORDER BY created_at DESC, id ASC"
      : "SELECT * FROM projected_disputes ORDER BY created_at DESC, id ASC";
    const rows = (invoiceId
      ? getDatabase().prepare(sql).all(invoiceId)
      : getDatabase().prepare(sql).all()) as any[];
    return rows.map((row) => ({
      id: row.id,
      invoice_id: row.invoice_id,
      initiator: row.initiator,
      reason: row.reason,
      status: row.status as ChainDisputeStatus,
      created_at: Number(row.created_at),
      resolved_at: row.resolved_at == null ? undefined : Number(row.resolved_at),
      contract_version: row.contract_version ?? 1,
      event_schema_version: row.event_schema_version ?? 1,
      indexed_at: row.indexed_at,
    }));
  },

  listPage({
    invoiceId,
    limit,
    cursor,
  }: {
    invoiceId?: string;
    limit: number;
    cursor: CursorPayload | null;
  }): PageResult<DisputeRecord> {
    const scope = paginationScope({ invoiceId: invoiceId ?? null });
    if (cursor && cursor.scope !== scope) {
      throw new PaginationError("cursor scope mismatch");
    }

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (invoiceId) {
      conditions.push("invoice_id = ?");
      params.push(invoiceId);
    }
    if (cursor) {
      conditions.push("(created_at < ? OR (created_at = ? AND id > ?))");
      params.push(cursor.sort_val, cursor.sort_val, cursor.id);
    }

    let sql = "SELECT * FROM disputes";
    if (conditions.length > 0) sql += ` WHERE ${conditions.join(" AND ")}`;
    sql += " ORDER BY created_at DESC, id ASC LIMIT ?";

    const rows = getDatabase().prepare(sql).all(...params, limit + 1) as any[];
    const has_more = rows.length > limit;
    const data = rows.slice(0, limit).map(mapDispute);
    const last = data[data.length - 1];
    return {
      data,
      has_more,
      next_cursor:
        has_more && last
          ? encodeCursor({ id: last.id, sort_val: last.created_at, scope })
          : null,
    };
  },

  getById(disputeId: string): DisputeRecord | undefined {
    const row = getPreparedStatement("SELECT * FROM disputes WHERE id = ?").get(disputeId);
    return row ? mapDispute(row) : undefined;
  },

  getByInvoiceId(invoiceId: string): DisputeRecord | undefined {
    const row = getPreparedStatement(
      "SELECT * FROM disputes WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1"
    ).get(invoiceId);
    return row ? mapDispute(row) : undefined;
  },

  create(input: {
    invoice_id: string;
    initiator: string;
    reason: string;
    response_deadline: number;
    status?: DisputeStatus;
    contract_dispute_id?: string | null;
    source?: string;
  }): DisputeRecord {
    const now = nowSec();
    const record: DisputeRecord = {
      id: id("dsp"),
      invoice_id: input.invoice_id,
      initiator: input.initiator,
      reason: input.reason,
      status: input.status ?? "pending",
      response_deadline: input.response_deadline,
      created_at: now,
      updated_at: now,
      contract_dispute_id: input.contract_dispute_id ?? null,
      source: input.source ?? "api",
    };
    getPreparedStatement(`
      INSERT INTO disputes (id, invoice_id, initiator, reason, status, response_deadline, created_at, updated_at, contract_dispute_id, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.invoice_id,
      record.initiator,
      record.reason,
      record.status,
      record.response_deadline,
      record.created_at,
      record.updated_at,
      record.contract_dispute_id,
      record.source
    );
    return record;
  },

  updateStatus(disputeId: string, status: DisputeStatus): void {
    getPreparedStatement(`UPDATE disputes SET status = ?, updated_at = ? WHERE id = ?`).run(
      status,
      nowSec(),
      disputeId
    );
  },

  listEvidence(disputeId: string): DisputeEvidenceRecord[] {
    const rows = getPreparedStatement(
      `SELECT * FROM dispute_evidence WHERE dispute_id = ? ORDER BY created_at ASC, id ASC`
    ).all(disputeId) as any[];
    return rows.map(mapEvidence);
  },

  listResponses(disputeId: string): DisputeResponseRecord[] {
    const rows = getPreparedStatement(
      `SELECT * FROM dispute_responses WHERE dispute_id = ? ORDER BY created_at ASC, id ASC`
    ).all(disputeId) as any[];
    return rows.map(mapResponse);
  },

  addEvidence(input: {
    dispute_id: string;
    uploader: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    sha256: string;
    storage_key: string;
  }): DisputeEvidenceRecord {
    const record: DisputeEvidenceRecord = {
      id: id("ev"),
      created_at: nowSec(),
      ...input,
    };
    getPreparedStatement(`
      INSERT INTO dispute_evidence (id, dispute_id, uploader, file_name, mime_type, size_bytes, sha256, storage_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.dispute_id,
      record.uploader,
      record.file_name,
      record.mime_type,
      record.size_bytes,
      record.sha256,
      record.storage_key,
      record.created_at
    );
    return record;
  },

  addResponse(input: { dispute_id: string; responder: string; message: string }): DisputeResponseRecord {
    const record: DisputeResponseRecord = {
      id: id("rsp"),
      created_at: nowSec(),
      ...input,
    };
    getPreparedStatement(`
      INSERT INTO dispute_responses (id, dispute_id, responder, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(record.id, record.dispute_id, record.responder, record.message, record.created_at);
    return record;
  },

  countEvidence(disputeId: string): number {
    const row = getPreparedStatement(
      `SELECT COUNT(*) as c FROM dispute_evidence WHERE dispute_id = ?`
    ).get(disputeId) as any;
    return Number(row?.c ?? 0);
  },

  /**
   * Reconcile an on-chain dispute event with an API-created dispute row.
   * Matches by invoice id. If a row exists, updates status/contract id; otherwise creates one.
   */
  reconcileFromChainEvent(input: {
    invoice_id: string;
    initiator: string;
    reason?: string;
    status: DisputeStatus;
    contract_dispute_id?: string | null;
    created_at?: number;
    response_deadline?: number;
  }): DisputeRecord {
    const existing = this.getByInvoiceId(input.invoice_id);
    if (existing) {
      getPreparedStatement(
        `UPDATE disputes SET status = ?, contract_dispute_id = COALESCE(?, contract_dispute_id), updated_at = ? WHERE id = ?`
      ).run(input.status, input.contract_dispute_id ?? null, nowSec(), existing.id);
      return this.getById(existing.id) as DisputeRecord;
    }
    const now = input.created_at ?? nowSec();
    const record: DisputeRecord = {
      id: id("dsp"),
      invoice_id: input.invoice_id,
      initiator: input.initiator,
      reason: input.reason ?? "On-chain dispute",
      status: input.status,
      response_deadline: input.response_deadline ?? now + 7 * 24 * 60 * 60,
      created_at: now,
      updated_at: now,
      contract_dispute_id: input.contract_dispute_id ?? null,
      source: "chain",
    };
    getPreparedStatement(`
      INSERT INTO disputes (id, invoice_id, initiator, reason, status, response_deadline, created_at, updated_at, contract_dispute_id, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id, record.invoice_id, record.initiator, record.reason, record.status,
      record.response_deadline, record.created_at, record.updated_at, record.contract_dispute_id, record.source
    );
    return record;
  },
};
