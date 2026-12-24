import { Router } from "express";
import * as bidController from "../../controllers/v1/bids";
import {
  createQueryValidationMiddleware,
  createBodyValidationMiddleware,
  createParamsValidationMiddleware,
} from "../../middleware/validation";
import {
  getBidsQuerySchema,
  getMyBidsQuerySchema,
  createBidBodySchema,
  invoiceIdParamSchema,
  bidIdParamSchema,
} from "../../validators/bids";
import { apiKeyAuthMiddleware, optionalApiKeyAuth } from "../../middleware/api-key-auth";
import { requireSignature } from "../../middleware/request-signing";
import { degradedGuard } from "../../middleware/degraded-guard";

const router = Router();

/**
 * GET /api/v1/bids - Get ranked bids for an invoice
 * Query params: invoice_id (required), investor (optional), status (optional), limit, cursor
 */
router.get("/", createQueryValidationMiddleware(getBidsQuerySchema), optionalApiKeyAuth, bidController.getBids);

/**
 * POST /api/v1/bids - Place a new bid
 * Requires authentication (Bearer token in Authorization header)
 * Body: invoice_id, bid_amount, expected_return, expiration_timestamp
 */
router.post(
  "/",
  apiKeyAuthMiddleware,
  requireSignature,
  degradedGuard(),
  createBodyValidationMiddleware(createBidBodySchema),
  bidController.createBid
);

/**
 * GET /api/v1/bids/mine - List the authenticated investor's bids
 * Query params: status (optional), limit (1-100, default 50), offset (>= 0, default 0)
 */
router.get(
  "/mine",
  apiKeyAuthMiddleware,
  createQueryValidationMiddleware(getMyBidsQuerySchema),
  bidController.getMyBids
);

/**
 * GET /api/v1/bids/:bidId - Get a single bid by ID (owner-only, returns ETag)
 */
router.get(
  "/:bidId",
  apiKeyAuthMiddleware,
  createParamsValidationMiddleware(bidIdParamSchema),
  bidController.getBidById
);

/**
 * POST /api/v1/bids/:bidId/withdraw - Withdraw a Placed bid (owner-only, If-Match required)
 */
router.post(
  "/:bidId/withdraw",
  apiKeyAuthMiddleware,
  requireSignature,
  degradedGuard(),
  createParamsValidationMiddleware(bidIdParamSchema),
  bidController.withdrawBid
);

/**
 * GET /api/v1/bids/:invoiceId/best - Get the best bid for an invoice
 */
router.get("/:invoiceId/best", createParamsValidationMiddleware(invoiceIdParamSchema), bidController.getBestBid);

/**
 * GET /api/v1/bids/:invoiceId/ranked - Get ranked bids for an invoice
 */
router.get("/:invoiceId/ranked", createParamsValidationMiddleware(invoiceIdParamSchema), bidController.getTopBids);

export default router;
