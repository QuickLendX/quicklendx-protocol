import { Request, Response, NextFunction } from "express";
import { Bid, BidStatus } from "../../types/contract";
import { CreateBidBody, createBidBodySchema, getMyBidsQuerySchema } from "../../validators/bids";
import { applyCacheHeaders, CC_NO_STORE, computeETag, assertConditionalWrite } from "../../middleware/cache-headers";
import { invoiceStore } from "../../services/invoiceStore";
import { labelRecord } from "../../services/versioningService";
import { freshnessService } from "../../services/freshnessService";
import { parsePaginationParams, PaginationError, applyPagination } from "../../utils/pagination";
import { SnapshotService } from "../../services/snapshotService";
import { bidStore } from "../../services/bidStore";
import { BidStoreError } from "../../errors/bid-store-error";
import {
  exposureService,
  ExposureCapExceededError,
  InvalidAmountError,
} from "../../services/exposureService";
import crypto from "crypto";
import { assertInvoiceId } from "../../lib/entityId";
import { auditService } from "../../services/auditService";
import { sendError, HttpError } from "../../middleware/http-error";

/**
 * Mapping of BidStoreError codes to HTTP status and error codes.
 * This replaces fragile substring matching with a typed mapping table.
 */
const BID_STORE_ERROR_MAP: Record<string, { status: number; code: string }> = {
  INVOICE_NOT_FOUND: { status: 404, code: "INVOICE_NOT_FOUND" },
  INVOICE_NOT_VERIFIED: { status: 400, code: "INVALID_BID" },
  DUPLICATE_BID: { status: 409, code: "DUPLICATE_BID" },
  INVALID_BID_AMOUNT: { status: 400, code: "INVALID_BID" },
  INVALID_EXPECTED_RETURN: { status: 400, code: "INVALID_BID" },
  BID_NOT_FOUND: { status: 404, code: "BID_NOT_FOUND" },
  INVALID_BID_STATE: { status: 409, code: "INVALID_BID_STATE" },
};

/**
 * Create a new bid.
 * Requires authentication (apiKeyAuth middleware).
 * Validates:
 * - Invoice exists and is Verified status
 * - No duplicate active bid from same investor on same invoice
 * - Bid amount >= 1
 * - Expected return >= bid amount
 * - Investor's aggregate exposure (active bids + unsettled positions) plus
 *   this new bid does not exceed EXPOSURE_CAP_PER_INVESTOR_USD — otherwise
 *   the request is rejected with 429 EXPOSURE_CAP_EXCEEDED before any
 *   expensive chain interaction is attempted.
 */
export const createBid = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.apiKey) {
      return sendError(res, req, HttpError.unauthorized());
    }

    const validated = createBidBodySchema.parse(req.body);
    assertInvoiceId(validated.invoice_id);

    // ── Exposure-cap gate ────────────────────────────────────────────────
    // Compute the investor's current USD-equivalent exposure across
    // MOCK_BIDS, MOCK_SETTLEMENTS, and the persisted bidStore / settlement
    // tables, then check whether this new bid would push them past the
    // configured EXPOSURE_CAP_PER_INVESTOR_USD. Returning 429 here avoids
    // a wasted RPC round-trip when the chain would reject the bid anyway.
    const investor = req.apiKey.created_by;
    const currency = validated.currency ?? "USDC";
    try {
      await exposureService.assertWithinCap(
        investor,
        validated.bid_amount,
        currency,
      );
    } catch (err) {
      if (err instanceof ExposureCapExceededError) {
        return sendError(res, req, new HttpError(err.message, {
          status: 429,
          code: "EXPOSURE_CAP_EXCEEDED",
          details: {
            currentExposureUsd: err.currentExposureUsd.toString(),
            attemptedUsd: err.attemptedUsd.toString(),
            capUsd: err.capUsd.toString(),
            investor: err.investor,
          },
        }));
      }
      if (err instanceof InvalidAmountError) {
        return sendError(res, req, HttpError.badRequest(err.message, "INVALID_BID"));
      }
      throw err;
    }

    // Generate deterministic bid_id (contract-like ID)
    const bidId = "0x" + crypto.randomBytes(32).toString("hex");
    const timestamp = Math.floor(Date.now() / 1000);

    const bid = await bidStore.createBid({
      ...validated,
      bid_id: bidId,
      investor: req.apiKey.created_by,
      timestamp,
      created_by: req.apiKey.created_by,
    });

    res.status(201).json({ data: bid });
  } catch (error: any) {
    // Use typed mapping table for BidStoreError instead of substring matching
    if (BidStoreError.isBidStoreError(error)) {
      const mapping = BID_STORE_ERROR_MAP[error.code];
      if (mapping) {
        return sendError(res, req, new HttpError(error.message, {
          status: mapping.status,
          code: mapping.code,
        }));
      }
      // Unknown BidStoreError code - fall through to generic handling
    }

    // Fallback for plain Errors still thrown elsewhere in this path
    const message: string = typeof error?.message === "string" ? error.message : "";
    const fallbackCodes: Record<string, { status: number; code: string }> = {
      "Invoice not found": { status: 404, code: "INVOICE_NOT_FOUND" },
      "Cannot place bid": { status: 400, code: "INVALID_BID" },
      "already has an active bid": { status: 409, code: "DUPLICATE_BID" },
      "Bid amount must be": { status: 400, code: "INVALID_BID" },
      "Expected return": { status: 400, code: "INVALID_BID" },
    };

    for (const [pattern, mapping] of Object.entries(fallbackCodes)) {
      if (message.includes(pattern)) {
        return sendError(res, req, new HttpError(error.message, mapping));
      }
    }

    next(error);
  }
};

/**
 * Get bids for an invoice with optional filtering and pagination.
 * Returns ranked bids (best first) by default.
 * Filters: invoice_id (required), investor (optional), status (optional)
 */
export const getBids = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const params = parsePaginationParams(req.query);
    const { invoice_id, investor, status } = req.query;

    if (!invoice_id) {
      return sendError(res, req, HttpError.badRequest("invoice_id is required", "MISSING_REQUIRED_FIELD"));
    }
    assertInvoiceId(invoice_id as string);

    const filters = {
      investor: investor as string | undefined,
      status: status as BidStatus | undefined,
    };

    // Tenant isolation: the invoice owner may see every bid on their invoice;
    // any other authenticated caller is restricted to their own bids. An
    // explicit investor filter for a different tenant yields an empty page.
    // Unauthenticated (public marketplace) reads are unchanged.
    const tenant = req.apiKey?.created_by;
    if (tenant) {
      const owner = invoiceStore.findInvoiceById(invoice_id as string)?.business;
      if (owner !== tenant) {
        if (filters.investor && filters.investor !== tenant) {
          const emptyBody = { data: [], next_cursor: null, has_more: false };
          applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body: emptyBody });
          res.json(emptyBody);
          return;
        }
        filters.investor = tenant;
      }
    }

    const page = await bidStore.getBidsPaginated(
      invoice_id as string,
      params.limit,
      params.cursor,
      filters
    );

    applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body: page });
    res.json({ data: page.data, next_cursor: page.next_cursor, has_more: page.has_more });
  } catch (error) {
    if (error instanceof PaginationError) {
      return sendError(res, req, HttpError.badRequest(error.message, "INVALID_PAGINATION"));
    }
    next(error);
  }
};

/**
 * Get the authenticated investor's bids across all invoices.
 * Requires authentication (apiKeyAuth middleware).
 * Supports optional status filtering and bounded offset pagination.
 */
export const getMyBids = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.apiKey) {
      return sendError(res, req, HttpError.unauthorized());
    }

    const { status, limit, offset } = getMyBidsQuerySchema.parse(req.query);
    const { bids, total } = await bidStore.getBidsForInvestor(
      req.apiKey.created_by,
      limit,
      offset
    );

    const numericTotal = Number(total);
    const data = status
      ? bids.filter((bid) => bid.status === status).slice(0, limit)
      : bids.slice(0, limit);
    const effectiveTotal = status ? data.length : numericTotal;
    const hasMore = status
      ? offset + bids.length < numericTotal
      : offset + data.length < numericTotal;

    const body = {
      data,
      pagination: {
        limit,
        offset,
        total: effectiveTotal,
        has_more: hasMore,
      },
    };

    applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body });
    return res.json(body);
  } catch (error) {
    next(error);
  }
};

/**
 * Get the best bid for an invoice.
 * Returns the highest-ranked Placed bid, or 404 if none exist.
 */
export const getBestBid = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const { invoiceId } = req.params;
    assertInvoiceId(invoiceId as string);
    const bestBid = await bidStore.getBestBid(invoiceId as string);
    if (!bestBid) {
      return sendError(res, req, HttpError.notFound("No best bid found for this invoice", "BEST_BID_NOT_FOUND"));
    }
    res.json({ data: bestBid });
  } catch (error) {
    next(error);
  }
};

/**
 * Get ranked bids for an invoice.
 * Returns all Placed bids sorted by contract ranking logic (best first).
 */
export const getTopBids = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const { invoiceId } = req.params;
    assertInvoiceId(invoiceId as string);
    const topBids = await bidStore.getRankedBids(invoiceId as string, 100);
    res.json({ data: topBids });
  } catch (error) {
    next(error);
  }
};

/**
 * Get a single bid by ID (owner-only).
 * Returns Cache-Control: no-store and a strong ETag so clients can safely
 * perform conditional writes (e.g. POST /api/v1/bids/:bidId/withdraw).
 * Returns 404 for missing bids or bids owned by another investor so existence
 * is not leaked.
 */
export const getBidById = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.apiKey) {
      return sendError(res, req, HttpError.unauthorized());
    }

    const { bidId } = req.params;
    const bid = await bidStore.getBidById(bidId as string);
    if (!bid || bid.investor !== req.apiKey.created_by) {
      res.setHeader("Cache-Control", CC_NO_STORE);
      return sendError(res, req, HttpError.notFound("Bid not found", "BID_NOT_FOUND"));
    }

    const body = { data: bid };
    const etag = computeETag(JSON.stringify(body));
    res.setHeader("Cache-Control", CC_NO_STORE);
    res.setHeader("ETag", etag);
    return res.status(200).json(body);
  } catch (error) {
    next(error);
  }
};

/**
 * Withdraw a Placed bid owned by the authenticated investor.
 * Requires If-Match ETag (optimistic concurrency) and records an audit entry.
 */
export const withdrawBid = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.apiKey) {
      return sendError(res, req, HttpError.unauthorized());
    }

    const { bidId } = req.params;
    const actor = req.apiKey.created_by;
    const bid = await bidStore.getBidById(bidId as string);

    // Ownership check: return 404 for non-owners so existence is not leaked.
    if (!bid || bid.investor !== actor) {
      res.setHeader("Cache-Control", CC_NO_STORE);
      return sendError(res, req, HttpError.notFound("Bid not found", "BID_NOT_FOUND"));
    }

    // State check: only Placed bids can be withdrawn.
    if (bid.status !== BidStatus.Placed) {
      res.setHeader("Cache-Control", CC_NO_STORE);
      return sendError(res, req, HttpError.conflict(
        `Cannot withdraw bid in status ${bid.status}. Only Placed bids can be withdrawn.`,
        "INVALID_BID_STATE"
      ));
    }

    // Optimistic concurrency: If-Match header is required (428 when missing, 412 when stale).
    const rawIfMatch = req.headers?.["if-match"];
    const ifMatch = Array.isArray(rawIfMatch) ? rawIfMatch.join(",") : rawIfMatch;
    if (!ifMatch || ifMatch.trim() === "") {
      res.setHeader("Cache-Control", CC_NO_STORE);
      return sendError(res, req, new HttpError("If-Match header is required", {
        status: 428,
        code: "PRECONDITION_REQUIRED",
      }));
    }

    const currentETag = computeETag(JSON.stringify({ data: bid }));
    if (assertConditionalWrite(req, res, currentETag, { required: true })) {
      return;
    }

    const updated = await bidStore.updateBidStatus(
      bidId as string,
      BidStatus.Withdrawn,
      actor
    );
    if (!updated) {
      res.setHeader("Cache-Control", CC_NO_STORE);
      return sendError(res, req, HttpError.notFound("Bid not found", "BID_NOT_FOUND"));
    }

    const auditParams = {
      bidId: updated.bid_id,
      invoiceId: updated.invoice_id,
      previousStatus: bid.status,
      newStatus: updated.status,
    };
    try {
      auditService.append({
        actor,
        operation: "BID_WITHDRAW",
        params: auditParams,
        redactedParams: auditParams,
        ip: req.ip || "unknown",
        userAgent: String(req.headers["user-agent"] || "unknown"),
        effect: `Bid ${updated.bid_id} withdrawn`,
        success: true,
      });
    } catch {
      // Do not fail the withdrawal response if audit log I/O fails.
    }

    const responseBody = { data: updated };
    const newETag = computeETag(JSON.stringify(responseBody));
    res.setHeader("Cache-Control", CC_NO_STORE);
    res.setHeader("ETag", newETag);
    return res.status(200).json(responseBody);
  } catch (error) {
    next(error);
  }
};

// Legacy mock export for compatibility with existing export/reporting services.
//
// IMPORTANT: this array is intentionally exposed (not encapsulated) so the
// exposureService can read live mock fixtures in tests and so the export
// pipeline keeps working. Mutations are allowed in tests; production code
// must not push to this array.
export const MOCK_BIDS: any[] = [];
