import { z } from "zod";
import { getBidsQuerySchema, hexStringSchema } from "./shared";
import { BidStatus } from "../types/contract";

export { getBidsQuerySchema };

/**
 * Schema for validating GET /api/v1/bids/mine query parameters.
 */
export const getMyBidsQuerySchema = z.object({
  status: z.nativeEnum(BidStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export type GetMyBidsQuery = z.infer<typeof getMyBidsQuerySchema>;

/**
 * Schema for validating :invoiceId route parameter.
 * Accepts either a hex string (0x...) or a plain string (for mocks/tests).
 */
export const invoiceIdParamSchema = z.object({
  invoiceId: z.union([hexStringSchema, z.string().min(1)]),
});

/**
 * Schema for the POST /api/v1/bids body.
 *
 * Validation responsibilities are split between this schema (structural /
 * shape validation) and the exposureService (policy / business validation):
 *
 *  • This schema enforces the wire-format rules: hex invoice IDs, positive
 *    integer-string amounts, positive integer expiration timestamps.
 *  • The exposureService, invoked from the controller, enforces the
 *    per-investor exposure cap (sum of active bids + unsettled positions),
 *    returning 429 EXPOSURE_CAP_EXCEEDED when the cap would be violated.
 *
 * The two layers compose cleanly:
 *   POST /bids → schema.parse  → exposureService.assertWithinCap → bidStore.createBid
 */
export const createBidBodySchema = z.object({
  invoice_id: z.string().refine(
    (val) => /^0x[a-fA-F0-9]+$/.test(val) || /^inv_[0-9A-HJKMNP-TV-Z]{26}$/i.test(val),
    "Must be a valid invoice ID (hex or inv_ ULID)"
  ),
  bid_amount: z.string().regex(/^[0-9]+$/, "Must be a positive numeric value as string"),
  expected_return: z.string().regex(/^[0-9]+$/, "Must be a positive numeric value as string"),
  expiration_timestamp: z.number().int().positive(),
  /**
   * Optional currency tag. Defaults to USDC when absent (matches the
   * exposureService default and the legacy MOCK_BIDS shape). Must be a
   * 3–4 letter code; anything else is rejected at the schema layer so the
   * controller never has to second-guess the value.
   */
  currency: z.string().regex(/^[A-Za-z]{3,4}$/, "Must be a 3–4 letter currency code").optional(),
});

export type CreateBidBody = z.infer<typeof createBidBodySchema>;
