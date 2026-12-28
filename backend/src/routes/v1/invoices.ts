import { Router } from "express";
import * as invoiceController from "../../controllers/v1/invoices";
import * as disputeController from "../../controllers/v1/disputes";
import * as invoiceActivityController from "../../controllers/v1/invoice-activity";
import {
  createQueryValidationMiddleware,
  createParamsValidationMiddleware,
} from "../../middleware/validation";
import {
  getInvoicesQuerySchema,
  invoiceIdParamSchema,
  invoiceIdParamForDisputesSchema,
  getInvoiceActivityQuerySchema,
} from "../../validators/invoices";
import { optionalApiKeyAuth } from "../../middleware/api-key-auth";
import { degradedGuard } from "../../middleware/degraded-guard";

const router = Router();

function optionalUserAuth(req: any, _res: any, next: any) {
  const authHeader = req.header("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token && !req.user) req.user = { userId: token };
  }
  next();
}

router.get("/", createQueryValidationMiddleware(getInvoicesQuerySchema), optionalApiKeyAuth, invoiceController.getInvoices);
router.get("/:id", createParamsValidationMiddleware(invoiceIdParamSchema), optionalApiKeyAuth, invoiceController.getInvoiceById);

/**
 * GET /api/v1/invoices/:id/activity — one ordered timeline covering the
 * invoice lifecycle, its bid history, and its settlement history.
 * Param accepts on-chain hex ids or `inv_` ULIDs (matching assertInvoiceId).
 */
router.get(
  "/:id/activity",
  createParamsValidationMiddleware(invoiceIdParamSchema),
  createQueryValidationMiddleware(getInvoiceActivityQuerySchema),
  optionalApiKeyAuth,
  invoiceActivityController.getInvoiceActivity
);

router.get("/:id/disputes", createParamsValidationMiddleware(invoiceIdParamForDisputesSchema), disputeController.getDisputes);
router.post("/:id/disputes", createParamsValidationMiddleware(invoiceIdParamForDisputesSchema), optionalUserAuth, disputeController.createDispute);

router.post("/", degradedGuard(), invoiceController.createInvoice);

export default router;
