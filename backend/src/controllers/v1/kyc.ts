/**
 * KYC Controller
 *
 * User endpoints  (requireUserAuth):
 *   POST   /api/v1/kyc          – submit or resubmit a KYC payload
 *   GET    /api/v1/kyc/status   – read own KYC status
 *
 * Admin endpoints (requireAdminRoles):
 *   GET    /api/v1/kyc/admin/pending      – list pending submissions
 *   GET    /api/v1/kyc/admin/:id          – view a decrypted record (audited)
 *   POST   /api/v1/kyc/admin/:id/review   – approve or reject
 *
 * Security invariants:
 *  - Encrypted ciphertext is never returned to the submitting user.
 *  - Every admin decrypt is appended to the persistent audit log.
 *  - PII never appears in log statements; use hashForLog() for correlation.
 *  - Status transitions are enforced by kycRecordStore; illegal ones → 409.
 */

import { Request, Response, NextFunction } from "express";
import { KycService, LocalKeyProvider, hashForLog } from "../../services/kycService";
import { kycRecordStore, KycTransitionError } from "../../services/kycRecordStore";
import { auditService } from "../../services/auditService";
import { getUser } from "../../middleware/userAuth";
import { getAdminContext } from "../../middleware/rbac";
import {
  kycSubmitSchema,
  kycReviewSchema,
  kycListQuerySchema,
} from "../../validators/kyc";
import type { KycRecord } from "../../services/kycRecordStore";

// ---------------------------------------------------------------------------
// Module-level KycService instance.
// Tests replace this via setKycServiceForTest().
// ---------------------------------------------------------------------------

let kycService: KycService | null = null;

function getKycService(): KycService {
  if (!kycService) {
    const kekHex = process.env.KYC_KEK_HEX;
    if (!kekHex || kekHex.length !== 64) {
      throw new Error(
        "KYC_KEK_HEX must be set to a 64-character hex string before KYC operations can proceed.",
      );
    }
    kycService = new KycService(new LocalKeyProvider(kekHex));
  }
  return kycService;
}

export function setKycServiceForTest(svc: KycService): void {
  kycService = svc;
}

// ---------------------------------------------------------------------------
// Audit helper – captures the minimum needed fields; PII never logged.
// ---------------------------------------------------------------------------

function getClientIp(req: Request): string {
  return (
    (req.headers["x-forwarded-for"] as string | undefined)
      ?.split(",")[0]
      ?.trim() ??
    req.ip ??
    "unknown"
  );
}

function getClientAgent(req: Request): string {
  return (req.headers["user-agent"] as string | undefined) ?? "unknown";
}

// ---------------------------------------------------------------------------
// User: submit KYC
// ---------------------------------------------------------------------------

export const submitKyc = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = getUser(req);

    // Validate payload
    const parsed = kycSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          message: "Validation failed",
          code: "VALIDATION_ERROR",
          details: parsed.error.issues.map((i) => ({
            field: i.path.join("."),
            message: i.message,
          })),
        },
      });
      return;
    }

    // Encrypt via KycService (envelope encryption, PII stays encrypted at rest)
    const svc = getKycService();
    const encryptedRecord = await svc.encrypt({ ...parsed.data, userId });

    let record: KycRecord;
    try {
      record = kycRecordStore.submit(userId, encryptedRecord);
    } catch (err) {
      if (err instanceof KycTransitionError) {
        res.status(409).json({
          error: { message: err.message, code: err.code },
        });
        return;
      }
      throw err;
    }

    // Audit submission – PII-free: use a one-way hash of userId for correlation
    auditService.append({
      actor: hashForLog(userId),
      operation: "KYC_SUBMIT",
      params: { kycId: record.id, entityType: parsed.data.entity_type },
      redactedParams: { kycId: record.id, entityType: parsed.data.entity_type },
      ip: getClientIp(req),
      userAgent: getClientAgent(req),
      effect: `KYC record ${record.id} created with status=pending`,
      success: true,
    });

    res.status(201).json({
      id: record.id,
      status: record.status,
      submitted_at: record.submittedAt,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// User: get own KYC status
// ---------------------------------------------------------------------------

export const getKycStatusForUser = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  try {
    const userId = getUser(req);
    const record = kycRecordStore.findByUserId(userId);

    if (!record) {
      res.status(404).json({
        error: { message: "No KYC record found.", code: "KYC_NOT_FOUND" },
      });
      return;
    }

    // Status-only response – encrypted payload is never returned to the user
    res.json({
      id: record.id,
      status: record.status,
      submitted_at: record.submittedAt,
      verified_at: record.verifiedAt,
      review_note:
        record.status === "rejected" ? record.metadata.reviewNote : undefined,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// Admin: list pending (or filtered) submissions
// ---------------------------------------------------------------------------

export const listKycSubmissions = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  try {
    const qParsed = kycListQuerySchema.safeParse(req.query);
    if (!qParsed.success) {
      res.status(400).json({
        error: { message: "Invalid query parameters", code: "VALIDATION_ERROR" },
      });
      return;
    }
    const { status, limit, offset } = qParsed.data;

    const { records, total } = kycRecordStore.list({ status, limit, offset });

    // Strip encrypted payload – admins see metadata only in list view
    const data = records.map((r) => ({
      id: r.id,
      user_id_hash: hashForLog(r.userId),
      status: r.status,
      submitted_at: r.submittedAt,
      verified_at: r.verifiedAt,
      review_note: r.metadata.reviewNote,
      submission_count: r.metadata.submissionCount,
    }));

    res.json({ data, total, limit, offset });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// Admin: view decrypted record (audited)
// ---------------------------------------------------------------------------

export const getKycRecord = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { id } = req.params as { id: string };
    const adminCtx = getAdminContext(req);

    const record = kycRecordStore.findById(id);
    if (!record) {
      res.status(404).json({
        error: { message: "KYC record not found.", code: "KYC_NOT_FOUND" },
      });
      return;
    }

    const svc = getKycService();
    const decrypted = await svc.decrypt(record.encryptedRecord);

    // Audit every decrypt – role + record id only, no PII
    auditService.append({
      actor: adminCtx.envName,
      operation: "KYC_ADMIN_VIEW",
      params: { kycId: id, role: adminCtx.role },
      redactedParams: { kycId: id, role: adminCtx.role },
      ip: getClientIp(req),
      userAgent: getClientAgent(req),
      effect: `Admin decrypted KYC record ${id}`,
      success: true,
    });

    res.json({
      id: record.id,
      status: record.status,
      submitted_at: record.submittedAt,
      verified_at: record.verifiedAt,
      review_note: record.metadata.reviewNote,
      submission_count: record.metadata.submissionCount,
      // KycService.decrypt() already redacts SENSITIVE_FIELDS
      payload: decrypted,
    });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// Admin: approve or reject
// ---------------------------------------------------------------------------

export const reviewKycRecord = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  try {
    const { id } = req.params as { id: string };
    const adminCtx = getAdminContext(req);

    const parsed = kycReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          message: "Validation failed",
          code: "VALIDATION_ERROR",
          details: parsed.error.issues.map((i) => ({
            field: i.path.join("."),
            message: i.message,
          })),
        },
      });
      return;
    }

    const { decision, reason } = parsed.data;

    let updated: KycRecord;
    try {
      if (decision === "approve") {
        updated = kycRecordStore.approve(id, adminCtx.envName, reason);
      } else {
        if (!reason) {
          res.status(400).json({
            error: {
              message: "A rejection reason is required.",
              code: "REASON_REQUIRED",
            },
          });
          return;
        }
        updated = kycRecordStore.reject(id, adminCtx.envName, reason);
      }
    } catch (err) {
      if (err instanceof KycTransitionError) {
        res.status(409).json({
          error: { message: err.message, code: err.code },
        });
        return;
      }
      if (err instanceof Error && err.message.includes("not found")) {
        res.status(404).json({
          error: { message: "KYC record not found.", code: "KYC_NOT_FOUND" },
        });
        return;
      }
      throw err;
    }

    // Audit the review decision – no PII
    auditService.append({
      actor: adminCtx.envName,
      operation:
        decision === "approve" ? "KYC_ADMIN_APPROVE" : "KYC_ADMIN_REJECT",
      params: { kycId: id, role: adminCtx.role, hasReason: Boolean(reason) },
      redactedParams: { kycId: id, role: adminCtx.role, hasReason: Boolean(reason) },
      ip: getClientIp(req),
      userAgent: getClientAgent(req),
      effect: `KYC record ${id} ${decision === "approve" ? "approved" : "rejected"} by ${adminCtx.envName}`,
      success: true,
    });

    res.json({
      id: updated.id,
      status: updated.status,
      verified_at: updated.verifiedAt,
      review_note: updated.metadata.reviewNote,
      reviewed_by: updated.metadata.reviewedBy,
      reviewed_at: updated.metadata.reviewedAt,
    });
  } catch (err) {
    next(err);
  }
};
