import { z } from "zod";

// ---------- Enums (must match backend/openapi.yaml) ----------
export const InvoiceStatus = z.enum([
  "Pending",
  "Verified",
  "Funded",
  "Paid",
  "Defaulted",
  "Cancelled",
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

export const BidStatus = z.enum([
  "Placed",
  "Accepted",
  "Rejected",
  "Withdrawn",
]);
export type BidStatus = z.infer<typeof BidStatus>;

export const SettlementStatus = z.enum(["Pending", "Completed", "Failed"]);
export type SettlementStatus = z.infer<typeof SettlementStatus>;

export const InvestmentStatus = z.enum(["Pending", "Active", "Closed"]);
export type InvestmentStatus = z.infer<typeof InvestmentStatus>;

export const DisputeStatus = z.enum(["Open", "Resolved", "Cancelled"]);
export type DisputeStatus = z.infer<typeof DisputeStatus>;

// ---------- Primitive validators ----------
export const HexId = z.string().regex(/^0x[0-9a-fA-F]+$/);
export type HexId = z.infer<typeof HexId>;

export const StellarAddress = z.string().regex(/^G[A-Z2-7]{55}$/);
export type StellarAddress = z.infer<typeof StellarAddress>;

export const I128String = z.string().regex(/^-?\d+$/);
export type I128String = z.infer<typeof I128String>;

// ---------- Component schemas ----------
export const FreshnessMetadata = z.object({
  lastIndexedLedger: z.number().int(),
  indexLagSeconds: z.number().int(),
  lastUpdatedAt: z.string().datetime(),
  cursor: z.string().optional(),
});
export type FreshnessMetadata = z.infer<typeof FreshnessMetadata>;

export const SystemStatus = z.object({
  status: z.string(),
  degraded: z.boolean(),
  lag: z.number().int(),
  level: z.string(),
});
export type SystemStatus = z.infer<typeof SystemStatus>;

export const Invoice = z.object({
  id: HexId,
  business: StellarAddress,
  amount: I128String,
  currency: z.string(),
  due_date: z.number().int(),
  status: InvoiceStatus,
  description: z.string().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  metadata: z.any().optional(),
  created_at: z.number().int(),
  updated_at: z.number().int(),
});
export type Invoice = z.infer<typeof Invoice>;

export const Bid = z.object({
  id: HexId,
  invoice_id: HexId,
  investor: StellarAddress,
  bid_amount: I128String,
  expected_return: I128String,
  status: BidStatus,
  timestamp: z.number().int(),
});
export type Bid = z.infer<typeof Bid>;

export const Settlement = z.object({
  id: HexId,
  invoice_id: HexId,
  amount: I128String,
  status: SettlementStatus,
  timestamp: z.number().int(),
});
export type Settlement = z.infer<typeof Settlement>;

export const PortfolioEntry = z.object({
  investor: StellarAddress,
  invoice_id: HexId,
  invested_amount: I128String,
  invested_at: z.number().int(),
});
export type PortfolioEntry = z.infer<typeof PortfolioEntry>;

export const Dispute = z.object({
  id: HexId,
  invoice_id: HexId,
  reason: z.string(),
  status: DisputeStatus,
  created_at: z.number().int(),
});
export type Dispute = z.infer<typeof Dispute>;

// ---------- Page generic ----------
export const Page = <T extends z.ZodTypeAny>(itemSchema: T) =>
  z.object({
    data: z.array(itemSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    freshness: FreshnessMetadata.optional(),
    system: SystemStatus.optional(),
  });

export type Page<T> = {
  data: T[];
  nextCursor: string | null;
  hasMore: boolean;
  freshness?: FreshnessMetadata;
  system?: SystemStatus;
};

// ---------- Shared v1 response schemas ----------
export const ApiFreshnessSchema = z.object({
  lastIndexedLedger: z.number().int(),
  indexLagSeconds: z.number(),
  lastUpdatedAt: z.string(),
  cursor: z.string(),
});
export type ApiFreshness = z.infer<typeof ApiFreshnessSchema>;

export const ApiInvoiceSchema = z.object({
  id: z.string(),
  business: z.string().optional().default(""),
  amount: z.string(),
  currency: z.string().optional().default("XLM"),
  due_date: z.number(),
  status: InvoiceStatus,
  description: z.string().optional().default(""),
  category: z.string().optional().default("General"),
  tags: z.array(z.string()).optional().default([]),
  metadata: z
    .object({
      customer_name: z.string().optional(),
      customer_address: z.string().optional(),
      tax_id: z.string().optional(),
    })
    .passthrough()
    .optional(),
  created_at: z.number().optional().default(0),
  updated_at: z.number().optional().default(0),
});
export type ApiInvoice = z.infer<typeof ApiInvoiceSchema>;

export const InvoicesResponseSchema = z.object({
  data: z.array(ApiInvoiceSchema),
  next_cursor: z.string().nullable().optional(),
  has_more: z.boolean().optional(),
  freshness: ApiFreshnessSchema.optional(),
});

export const ApiBidStatusSchema = z.enum([
  "Placed",
  "Withdrawn",
  "Accepted",
  "Expired",
  "Cancelled",
]);
export type ApiBidStatus = z.infer<typeof ApiBidStatusSchema>;

export const ApiBidSchema = z.object({
  bid_id: z.string(),
  invoice_id: z.string(),
  investor: z.string(),
  bid_amount: I128String,
  expected_return: I128String,
  timestamp: z.number(),
  status: ApiBidStatusSchema,
  expiration_timestamp: z.number(),
});
export type ApiBid = z.infer<typeof ApiBidSchema>;

export const BestBidResponseSchema = z.object({ data: ApiBidSchema });
export const CreateBidResponseSchema = z.object({ data: ApiBidSchema });

export const PortfolioEntrySchema = z.object({
  id: z.string(),
  investor: z.string(),
  invoice_id: z.string(),
  invested_amount: I128String,
  expected_return: I128String,
  status: z.enum(["Active", "Completed", "Defaulted", "Refunded"]),
  invested_at: z.number(),
});
export type ApiPortfolioEntry = z.infer<typeof PortfolioEntrySchema>;

export const PortfolioPageSchema = z.object({
  data: z.array(PortfolioEntrySchema),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
});
export type PortfolioPage = z.infer<typeof PortfolioPageSchema>;
