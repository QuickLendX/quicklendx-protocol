/**
 * KYC Record Store
 *
 * Thin SQLite persistence layer for kyc_records with an explicit status
 * machine enforced here before any DB write:
 *
 *   pending  ──► verified   (admin approves)
 *   pending  ──► rejected   (admin rejects)
 *   rejected ──► pending    (user resubmits)
 *
 * Any other transition returns a 409-ready KycTransitionError.
 *
 * PII is never logged – callers pass a userId hash or opaque ID for log
 * correlation, not raw PII.
 */

import { ulid } from "ulid";
import { getPreparedStatement } from "../lib/database";
import type { EncryptedRecord } from "./kycService";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type KycStatus = "pending" | "verified" | "rejected";

export interface KycDbRow {
  id: string;
  user_id: string;
  status: KycStatus;
  encrypted_data: string; // JSON-serialized EncryptedRecord
  submitted_at: number;
  verified_at: number | null;
  metadata: string; // JSON
}

export interface KycRecord {
  id: string;
  userId: string;
  status: KycStatus;
  encryptedRecord: EncryptedRecord;
  submittedAt: number;
  verifiedAt: number | null;
  metadata: {
    reviewNote?: string;
    reviewedBy?: string;
    reviewedAt?: string;
    submissionCount: number;
  };
}

// ---------------------------------------------------------------------------
// Status-machine error
// ---------------------------------------------------------------------------

export class KycTransitionError extends Error {
  readonly code = "ILLEGAL_KYC_TRANSITION" as const;
  constructor(
    public readonly from: KycStatus | null,
    public readonly to: KycStatus,
  ) {
    super(
      `Cannot transition KYC status from '${from ?? "none"}' to '${to}'.`,
    );
    this.name = "KycTransitionError";
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toKycRecord(row: KycDbRow): KycRecord {
  const meta = JSON.parse(row.metadata ?? "{}");
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    encryptedRecord: JSON.parse(row.encrypted_data) as EncryptedRecord,
    submittedAt: row.submitted_at,
    verifiedAt: row.verified_at ?? null,
    metadata: {
      reviewNote: meta.reviewNote,
      reviewedBy: meta.reviewedBy,
      reviewedAt: meta.reviewedAt,
      submissionCount: meta.submissionCount ?? 1,
    },
  };
}

function assertLegalTransition(
  current: KycStatus | null,
  next: KycStatus,
): void {
  const allowed: Partial<Record<KycStatus | "none", KycStatus[]>> = {
    none: ["pending"],
    pending: ["verified", "rejected"],
    rejected: ["pending"],
    verified: [], // terminal – re-verification requires DB-level admin override
  };

  const key: string = current ?? "none";
  const permitted = allowed[key] ?? [];
  if (!permitted.includes(next)) {
    throw new KycTransitionError(current, next);
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const kycRecordStore = {
  /**
   * Find the latest KYC record for a user, or null if none exists.
   */
  findByUserId(userId: string): KycRecord | null {
    const row = getPreparedStatement(
      "SELECT * FROM kyc_records WHERE user_id = ? ORDER BY submitted_at DESC LIMIT 1",
    ).get(userId) as KycDbRow | undefined;
    return row ? toKycRecord(row) : null;
  },

  /**
   * Find a KYC record by its own ID.
   */
  findById(id: string): KycRecord | null {
    const row = getPreparedStatement(
      "SELECT * FROM kyc_records WHERE id = ?",
    ).get(id) as KycDbRow | undefined;
    return row ? toKycRecord(row) : null;
  },

  /**
   * Create a new pending KYC record (first submission).
   * Throws KycTransitionError when the current status prohibits a new
   * submission (i.e. already pending or already verified).
   */
  submit(userId: string, encryptedRecord: EncryptedRecord): KycRecord {
    const existing = this.findByUserId(userId);
    assertLegalTransition(existing?.status ?? null, "pending");

    const id = ulid();
    const now = Date.now();
    const submissionCount = (existing?.metadata.submissionCount ?? 0) + 1;

    const metadata = JSON.stringify({ submissionCount });
    const encryptedDataJson = JSON.stringify(encryptedRecord);

    // If there is a previous record (rejected → resubmit), replace it.
    if (existing) {
      getPreparedStatement(
        `UPDATE kyc_records
         SET id = ?, status = 'pending', encrypted_data = ?, submitted_at = ?,
             verified_at = NULL, metadata = ?
         WHERE user_id = ?`,
      ).run(id, encryptedDataJson, now, metadata, userId);
    } else {
      getPreparedStatement(
        `INSERT INTO kyc_records (id, user_id, status, encrypted_data, submitted_at, verified_at, metadata)
         VALUES (?, ?, 'pending', ?, ?, NULL, ?)`,
      ).run(id, userId, encryptedDataJson, now, metadata);
    }

    return this.findById(id) as KycRecord;
  },

  /**
   * Approve a pending KYC record.
   * Throws KycTransitionError when the current status is not 'pending'.
   */
  approve(
    id: string,
    reviewedBy: string,
    note?: string,
  ): KycRecord {
    const record = this.findById(id);
    if (!record) throw new Error(`KYC record not found: ${id}`);
    assertLegalTransition(record.status, "verified");

    const now = Date.now();
    const meta = JSON.stringify({
      submissionCount: record.metadata.submissionCount,
      reviewedBy,
      reviewedAt: new Date(now).toISOString(),
      reviewNote: note ?? null,
    });

    getPreparedStatement(
      `UPDATE kyc_records
       SET status = 'verified', verified_at = ?, metadata = ?
       WHERE id = ?`,
    ).run(now, meta, id);

    return this.findById(id) as KycRecord;
  },

  /**
   * Reject a pending KYC record.
   * Throws KycTransitionError when the current status is not 'pending'.
   */
  reject(
    id: string,
    reviewedBy: string,
    reason: string,
  ): KycRecord {
    const record = this.findById(id);
    if (!record) throw new Error(`KYC record not found: ${id}`);
    assertLegalTransition(record.status, "rejected");

    const now = Date.now();
    const meta = JSON.stringify({
      submissionCount: record.metadata.submissionCount,
      reviewedBy,
      reviewedAt: new Date(now).toISOString(),
      reviewNote: reason,
    });

    getPreparedStatement(
      `UPDATE kyc_records
       SET status = 'rejected', verified_at = NULL, metadata = ?
       WHERE id = ?`,
    ).run(meta, id);

    return this.findById(id) as KycRecord;
  },

  /**
   * List records by status (for admin review queue).
   */
  list(opts: {
    status?: KycStatus;
    limit?: number;
    offset?: number;
  }): { records: KycRecord[]; total: number } {
    const limit = Math.min(opts.limit ?? 20, 100);
    const offset = opts.offset ?? 0;

    let baseQuery = "SELECT * FROM kyc_records";
    let countQuery = "SELECT COUNT(*) AS cnt FROM kyc_records";
    const params: (string | number)[] = [];

    if (opts.status) {
      baseQuery += " WHERE status = ?";
      countQuery += " WHERE status = ?";
      params.push(opts.status);
    }

    baseQuery += " ORDER BY submitted_at DESC LIMIT ? OFFSET ?";

    const rows = getPreparedStatement(baseQuery).all(
      ...params,
      limit,
      offset,
    ) as KycDbRow[];

    const countRow = getPreparedStatement(countQuery).get(
      ...params,
    ) as { cnt: number };

    return {
      records: rows.map(toKycRecord),
      total: countRow.cnt,
    };
  },
};
