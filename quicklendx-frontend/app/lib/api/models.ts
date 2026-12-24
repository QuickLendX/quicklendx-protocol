import { z } from "zod";

export const InvoiceStatusSchema = z.enum([
  "Pending",
  "Verified",
  "Funded",
  "Paid",
  "Defaulted",
  "Cancelled",
]);

export const InvoiceCategorySchema = z.enum([
  "Services",
  "Products",
  "Consulting",
  "Manufacturing",
  "Technology",
  "Healthcare",
  "Other",
]);

export const LineItemSchema = z.object({
  description: z.string(),
  quantity: z.string(),
  unit_price: z.string(),
  total: z.string(),
});

export const InvoiceMetadataSchema = z
  .object({
    customer_name: z.string().optional(),
    customer_address: z.string().optional(),
    tax_id: z.string().optional().default(""),
    line_items: z.array(LineItemSchema).optional().default([]),
    notes: z.string().optional().default(""),
  })
  .passthrough();

export const InvoiceSchema = z.object({
  id: z.string(),
  business: z.string().optional().default(""),
  investor: z.string().optional(),
  amount: z.string().regex(/^-?\d+$/, "Amount must be an integer string"),
  currency: z.string().optional().default("XLM"),
  due_date: z.number(),
  status: InvoiceStatusSchema,
  description: z.string().optional().default(""),
  category: InvoiceCategorySchema.optional().default("Other"),
  tags: z.array(z.string()).optional().default([]),
  metadata: InvoiceMetadataSchema.optional(),
  created_at: z.number().optional().default(0),
  updated_at: z.number().optional().default(0),
});

export const FreshnessMetadataSchema = z.object({
  lastIndexedLedger: z.number().int(),
  indexLagSeconds: z.number(),
  lastUpdatedAt: z.string(),
  cursor: z.string(),
});

export const InvoiceListResponseSchema = z.object({
  data: z.array(InvoiceSchema),
  next_cursor: z.string().nullable().optional().default(null),
  has_more: z.boolean().optional().default(false),
  freshness: FreshnessMetadataSchema.optional(),
});

export const BidStatusSchema = z.enum([
  "Placed",
  "Withdrawn",
  "Accepted",
  "Expired",
  "Cancelled",
]);

export const BidSchema = z.object({
  bid_id: z.string(),
  invoice_id: z.string(),
  investor: z.string(),
  bid_amount: z.string().regex(/^-?\d+$/, "Bid amount must be an integer string"),
  expected_return: z
    .string()
    .regex(/^-?\d+$/, "Expected return must be an integer string"),
  timestamp: z.number().int(),
  status: BidStatusSchema,
  expiration_timestamp: z.number().int(),
});

export const RankedBidsResponseSchema = z.object({
  data: z.array(BidSchema),
});

export const DisputeStatusSchema = z.enum([
  "None",
  "Open",
  "Disputed",
  "UnderReview",
  "Resolved",
  "Rejected",
]);

/**
 * Evidence metadata is reduced to exactly the three fields the disputes UI is
 * allowed to display. Anything else in the payload (uploader identity,
 * contact details, arbitrary metadata) is stripped by the transform.
 */
const DisputeEvidenceSchema = z
  .object({
    file_name: z.string().optional().default("Unnamed file"),
    file_type: z.string().optional().default("unknown"),
    file_hash: z.string().optional().default(""),
  })
  .passthrough()
  .transform(({ file_name, file_type, file_hash }) => ({
    file_name,
    file_type,
    file_hash,
  }));

const DisputeTimelineEventSchema = z
  .object({
    kind: z.string().optional().default(""),
    timestamp: z.number().optional().default(0),
  })
  .passthrough()
  .transform(({ kind, timestamp }) => ({ kind, timestamp }));

export const DisputeSchema = z.object({
  id: z.string(),
  invoice_id: z.string(),
  initiator: z.string(),
  reason: z.string(),
  status: DisputeStatusSchema,
  created_at: z.number().int(),
  resolved_at: z.number().int().optional(),
  under_review_at: z.number().int().optional(),
  review_started_at: z.number().int().optional(),
  response_deadline: z.number().optional(),
  deadline: z.number().optional(),
  respond_by: z.number().optional(),
  response_due_at: z.number().optional(),
  has_responded: z.boolean().optional(),
  responded_at: z.number().optional(),
  user_response_submitted_at: z.number().optional(),
  resolution_outcome: z.string().optional(),
  resolution_note: z.string().optional(),
  resolution: z.string().optional(),
  evidence: z.array(DisputeEvidenceSchema).optional().default([]),
  attachments: z.array(DisputeEvidenceSchema).optional().default([]),
  timeline: z.array(DisputeTimelineEventSchema).optional().default([]),
  contract_version: z.number().int().optional(),
  event_schema_version: z.number().int().optional(),
  indexed_at: z.string().optional(),
});

export const DisputesListResponseSchema = z.object({
  data: z.array(DisputeSchema),
  next_cursor: z.string().nullable().optional().default(null),
  has_more: z.boolean().optional().default(false),
});

export const SettlementStatusSchema = z.enum([
  "Pending",
  "Processing",
  "Paid",
  "Defaulted",
]);

export const SettlementSchema = z.object({
  id: z.string(),
  invoice_id: z.string(),
  amount: z
    .string()
    .regex(/^-?\d+$/, "Settlement amount must be an integer string"),
  payer: z.string(),
  recipient: z.string(),
  timestamp: z.number().int(),
  status: SettlementStatusSchema,
  contract_version: z.number().int().optional(),
  event_schema_version: z.number().int().optional(),
  indexed_at: z.string().optional(),
});

export const SettlementsListResponseSchema = z.object({
  data: z.array(SettlementSchema),
  next_cursor: z.string().nullable().optional().default(null),
  has_more: z.boolean().optional().default(false),
  freshness: FreshnessMetadataSchema.optional(),
});

export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;
export type InvoiceCategory = z.infer<typeof InvoiceCategorySchema>;
export type InvoiceMetadata = z.infer<typeof InvoiceMetadataSchema>;
export type Invoice = z.infer<typeof InvoiceSchema>;
export type FreshnessMetadata = z.infer<typeof FreshnessMetadataSchema>;
export type InvoiceListResponse = z.infer<typeof InvoiceListResponseSchema>;
export type BidStatus = z.infer<typeof BidStatusSchema>;
export type Bid = z.infer<typeof BidSchema>;
export type RankedBidsResponse = z.infer<typeof RankedBidsResponseSchema>;
export type DisputeStatus = z.infer<typeof DisputeStatusSchema>;
export type Dispute = z.infer<typeof DisputeSchema>;
export type DisputesListResponse = z.infer<typeof DisputesListResponseSchema>;
export type SettlementStatus = z.infer<typeof SettlementStatusSchema>;
export type Settlement = z.infer<typeof SettlementSchema>;
export type SettlementsListResponse = z.infer<
  typeof SettlementsListResponseSchema
>;
