import { z } from "zod";
import { positiveAmountSchema, stellarAddressSchema } from "./shared";

/**
 * Transaction-relay wire schemas (issue #3433).
 *
 * The relay never accepts a raw contract invocation from the client. Clients
 * name one of the allow-listed operations below and supply typed arguments;
 * the relay (src/services/txRelayService.ts) owns the mapping from operation
 * to contract method, builds the unsigned envelope, and simulates it.
 */

export const TX_RELAY_OPERATIONS = [
  "place_bid",
  "withdraw_bid",
  "accept_bid_and_fund",
  "process_partial_payment",
  "upload_invoice",
] as const;

export type TxRelayOperation = (typeof TX_RELAY_OPERATIONS)[number];

export const txRelayOperationSchema = z.enum(TX_RELAY_OPERATIONS);

/** Invoice ids accepted by the relay: on-chain hex or backend `inv_` ULID. */
const relayInvoiceIdSchema = z
  .string()
  .refine(
    (val) =>
      /^0x[a-fA-F0-9]+$/.test(val) || /^inv_[0-9A-HJKMNP-TV-Z]{26}$/i.test(val),
    "Must be a valid invoice ID (hex or inv_ ULID)"
  );

/** Relay bid ids: backend `bid_` ULID or hex contract bid id. */
const relayBidIdSchema = z
  .string()
  .refine(
    (val) =>
      /^0x[a-fA-F0-9]+$/.test(val) || /^bid_[0-9A-HJKMNP-TV-Z]{26}$/i.test(val),
    "Must be a valid bid ID (hex or bid_ ULID)"
  );

export const placeBidArgsSchema = z
  .object({
    invoice_id: relayInvoiceIdSchema,
    bid_amount: positiveAmountSchema,
    expected_return: positiveAmountSchema,
    expiration_timestamp: z.number().int().positive(),
    currency: z.string().regex(/^[A-Za-z]{3,4}$/).optional(),
  })
  .strict();

export const withdrawBidArgsSchema = z
  .object({
    bid_id: relayBidIdSchema,
  })
  .strict();

export const acceptBidArgsSchema = z
  .object({
    invoice_id: relayInvoiceIdSchema,
    bid_id: relayBidIdSchema,
  })
  .strict();

export const partialPaymentArgsSchema = z
  .object({
    invoice_id: relayInvoiceIdSchema,
    amount: positiveAmountSchema,
    nonce: z.string().min(8).max(128),
  })
  .strict();

export const uploadInvoiceArgsSchema = z
  .object({
    amount: positiveAmountSchema,
    currency: z.string().min(3).max(4),
    due_date: z.number().int().positive(),
    description: z.string().min(1).max(500),
    category: z.enum([
      "Services",
      "Products",
      "Consulting",
      "Manufacturing",
      "Technology",
      "Healthcare",
      "Other",
    ]),
    tags: z.array(z.string().max(50)).max(10).optional(),
  })
  .strict();

/** Per-operation argument schemas, keyed by allow-listed operation name. */
export const txOperationArgsSchemas = {
  place_bid: placeBidArgsSchema,
  withdraw_bid: withdrawBidArgsSchema,
  accept_bid_and_fund: acceptBidArgsSchema,
  process_partial_payment: partialPaymentArgsSchema,
  upload_invoice: uploadInvoiceArgsSchema,
} as const;

/** Source account schema — the wallet address that will sign the envelope. */
export const txSourceSchema = stellarAddressSchema;

/**
 * POST /api/v1/tx/prepare body.
 * `args` is validated against the per-operation schema by the relay service so
 * argument errors carry operation-specific context instead of a generic 400.
 */
export const prepareTxBodySchema = z
  .object({
    operation: txRelayOperationSchema,
    args: z.record(z.string(), z.unknown()),
    source: txSourceSchema.optional(),
  })
  .strict();

export type PrepareTxBody = z.infer<typeof prepareTxBodySchema>;

/**
 * POST /api/v1/tx/submit body.
 * `signed_xdr` is the wallet-signed envelope returned by `prepare`, with the
 * signature appended after the unsigned envelope payload.
 */
export const submitTxBodySchema = z
  .object({
    request_id: z.string().min(10).max(64),
    signed_xdr: z.string().min(16).max(65536),
  })
  .strict();

export type SubmitTxBody = z.infer<typeof submitTxBodySchema>;

/** GET /api/v1/tx/:hash route parameter — 64 lowercase/uppercase hex chars. */
export const txHashParamSchema = z.object({
  hash: z.string().regex(/^[a-fA-F0-9]{64}$/, "Must be a 64-character transaction hash"),
});

export type TxHashParam = z.infer<typeof txHashParamSchema>;
