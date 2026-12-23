import { Request, Response, NextFunction } from "express";
import {
  parsePaginationParams,
  applyPagination,
  paginationScope,
  PaginationError,
} from "../../utils/pagination";
import { applyCacheHeaders, CC_SHORT } from "../../middleware/cache-headers";
import { roleFromScopes } from "../../config/scopes";

export interface PortfolioEntry {
  id: string;
  investor: string;
  invoice_id: string;
  invested_amount: string;
  expected_return: string;
  status: "Active" | "Completed" | "Defaulted" | "Refunded";
  invested_at: number;
}

export const MOCK_PORTFOLIO = [
  {
    id: "0x0port001",
    investor: "GA...ABC",
    invoice_id: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
    invested_amount: "950000000",
    expected_return: "50000000",
    status: "Active",
    invested_at: Math.floor(Date.now() / 1000) - 3600,
  },
];

export const getPortfolio = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const apiKey = req.apiKey;
    if (!apiKey) {
      return res.status(401).json({
        error: { message: "Authentication required", code: "UNAUTHORIZED" },
      });
    }

    const params = parsePaginationParams(req.query);
    const requestedInvestor =
      typeof req.query.investor === "string" ? req.query.investor : undefined;
    const caller = apiKey.created_by;
    const isAdmin = roleFromScopes(apiKey.scopes) !== null;

    // Tenant isolation: non-admin callers are scoped to their own portfolio.
    // An explicit investor filter for a different account yields an empty page
    // (no existence leak), matching invoices.
    if (!isAdmin && requestedInvestor && requestedInvestor !== caller) {
      const emptyBody = {
        data: [],
        next_cursor: null,
        has_more: false,
      };
      if (applyCacheHeaders(req, res, { cacheControl: CC_SHORT, body: emptyBody })) {
        res.status(304).end();
        return;
      }
      res.json(emptyBody);
      return;
    }

    const effectiveInvestor = isAdmin ? (requestedInvestor ?? caller) : caller;
    const filtered = MOCK_PORTFOLIO.filter((p) => p.investor === effectiveInvestor);
    const result = applyPagination(
      filtered,
      "invested_at",
      params,
      paginationScope({ investor: effectiveInvestor })
    );

    if (applyCacheHeaders(req, res, { cacheControl: CC_SHORT, body: result })) {
      res.status(304).end();
      return;
    }
    res.json(result);
  } catch (error) {
    if (error instanceof PaginationError) {
      return res.status(400).json({
        error: { message: error.message, code: "INVALID_PAGINATION" },
      });
    }
    next(error);
  }
};
