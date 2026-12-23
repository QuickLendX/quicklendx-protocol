import { z } from "zod";
import { stellarAddressSchema } from "./shared";

export const getPortfolioQuerySchema = z.object({
  investor: stellarAddressSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export type GetPortfolioQuery = z.infer<typeof getPortfolioQuerySchema>;
