/**
 * KYC Routes – /api/v1/kyc
 *
 * User routes:
 *   POST  /            – submit (or resubmit after rejection) a KYC payload
 *   GET   /status      – read own KYC status
 *
 * Admin routes (require admin:* or write:* scope via requireAdminRoles):
 *   GET   /admin/pending      – list pending submissions (also accepts ?status=)
 *   GET   /admin/:id          – view decrypted record (audited)
 *   POST  /admin/:id/review   – approve or reject
 */

import { Router } from "express";
import { requireUserAuth } from "../../middleware/userAuth";
import { requireAdminRoles } from "../../middleware/rbac";
import { OPERATIONS_WRITE_ROLES, SUPPORT_READ_ROLES } from "../../types/rbac";
import {
  submitKyc,
  getKycStatusForUser,
  listKycSubmissions,
  getKycRecord,
  reviewKycRecord,
} from "../../controllers/v1/kyc";

const router = Router();

// ---------------------------------------------------------------------------
// User routes – authenticated by requireUserAuth (Bearer <userId>)
// ---------------------------------------------------------------------------

router.post("/", requireUserAuth, submitKyc);
router.get("/status", requireUserAuth, getKycStatusForUser);

// ---------------------------------------------------------------------------
// Admin routes – authenticated by requireAdminRoles (API-key with admin scopes)
// ---------------------------------------------------------------------------

router.get(
  "/admin/pending",
  requireAdminRoles(SUPPORT_READ_ROLES, "kyc.list"),
  listKycSubmissions,
);

router.get(
  "/admin/:id",
  requireAdminRoles(SUPPORT_READ_ROLES, "kyc.view"),
  getKycRecord,
);

router.post(
  "/admin/:id/review",
  requireAdminRoles(OPERATIONS_WRITE_ROLES, "kyc.review"),
  reviewKycRecord,
);

export default router;
