import { Router } from "express";
import * as disputeController from "../../controllers/v1/disputes";
import { requireUserAuth } from "../../middleware/userAuth";
import { requireAdminRoles } from "../../middleware/rbac";

const router = Router();

// Soft auth: set user when Bearer token is present; controller enforces authorization.
function optionalUserAuth(req: any, res: any, next: any) {
  const authHeader = req.header("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return next();
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return next();
  // Do not override if admin context was set by upstream middleware.
  if (!req.user) req.user = { userId: token };
  return next();
}

// Allow admin auth (sets adminContext) but do not fail if not admin; controller allows either.
function optionalAdminAuth(req: any, res: any, next: any) {
  // Try admin roles; if it fails, continue as user-only request.
  const mw = requireAdminRoles(["super_admin", "ops_admin", "finance_admin", "read_only_admin"] as any, "disputes:access");
  mw(req, res, (err?: any) => {
    if (err) return next();
    // requireAdminRoles sends response on failure; detect by headers sent
    return next();
  });
}

router.get("/:id", disputeController.getDisputeById);
router.post("/:id/evidence", optionalUserAuth, disputeController.uploadDisputeEvidence);
router.post("/:id/responses", optionalUserAuth, disputeController.createDisputeResponse);

export default router;
