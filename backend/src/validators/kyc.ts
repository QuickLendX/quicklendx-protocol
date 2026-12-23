/**
 * KYC Validators
 *
 * Zod schemas for the KYC submission endpoints.  The field names match the
 * SENSITIVE_FIELDS / PII_FIELDS constants in kycService.ts so they are
 * consistently identified as PII throughout the pipeline.
 *
 * Business and investor share a base set of required identity fields; each
 * variant adds its own domain-specific extras.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// Shared base – common identity fields required for every KYC submission
// ---------------------------------------------------------------------------

const kycBaseSchema = z.object({
  full_name: z.string().min(1).max(200),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD"),
  nationality: z.string().min(2).max(100),
  national_id: z.string().min(1).max(100).optional(),
  passport_number: z.string().min(1).max(50).optional(),
  address: z.object({
    street: z.string().min(1).max(300),
    city: z.string().min(1).max(100),
    country: z.string().min(2).max(100),
    postal_code: z.string().min(1).max(20).optional(),
  }),
  phone_number: z.string().min(7).max(30),
  email: z.string().email().max(254),
});

// ---------------------------------------------------------------------------
// Business KYC payload
// ---------------------------------------------------------------------------

export const businessKycSchema = kycBaseSchema.extend({
  entity_type: z.literal("business"),
  company_name: z.string().min(1).max(300),
  tax_id: z.string().min(1).max(50),
  registration_number: z.string().min(1).max(100),
  registered_country: z.string().min(2).max(100),
  bank_account: z
    .object({
      account_number: z.string().min(1).max(50),
      routing_number: z.string().min(1).max(50).optional(),
      bank_name: z.string().min(1).max(200).optional(),
      swift: z.string().min(8).max(11).optional(),
    })
    .optional(),
});

export type BusinessKycPayload = z.infer<typeof businessKycSchema>;

// ---------------------------------------------------------------------------
// Investor KYC payload
// ---------------------------------------------------------------------------

export const investorKycSchema = kycBaseSchema.extend({
  entity_type: z.literal("investor"),
  ssn: z.string().regex(/^\d{3}-\d{2}-\d{4}$/, "Must be XXX-XX-XXXX format").optional(),
  accredited_investor: z.boolean(),
  investment_experience: z
    .enum(["none", "beginner", "intermediate", "advanced"])
    .optional(),
  source_of_funds: z.string().min(1).max(500),
  bank_account: z
    .object({
      account_number: z.string().min(1).max(50),
      routing_number: z.string().min(1).max(50).optional(),
      bank_name: z.string().min(1).max(200).optional(),
      swift: z.string().min(8).max(11).optional(),
    })
    .optional(),
});

export type InvestorKycPayload = z.infer<typeof investorKycSchema>;

// ---------------------------------------------------------------------------
// Union – discriminated by entity_type
// ---------------------------------------------------------------------------

export const kycSubmitSchema = z.discriminatedUnion("entity_type", [
  businessKycSchema,
  investorKycSchema,
]);

export type KycSubmitPayload = z.infer<typeof kycSubmitSchema>;

// ---------------------------------------------------------------------------
// Admin review schemas
// ---------------------------------------------------------------------------

export const kycReviewSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().min(1).max(1000).optional(),
});

export type KycReviewPayload = z.infer<typeof kycReviewSchema>;

// ---------------------------------------------------------------------------
// Query / param helpers
// ---------------------------------------------------------------------------

export const kycIdParamSchema = z.object({
  id: z.string().min(1).max(100),
});

export const kycListQuerySchema = z.object({
  status: z.enum(["pending", "verified", "rejected"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export type KycListQuery = z.infer<typeof kycListQuerySchema>;
