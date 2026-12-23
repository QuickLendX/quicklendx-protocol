import { Request, Response, NextFunction } from "express";
import { Dispute } from "../../types/contract";
import { freshnessService } from "../../services/freshnessService";
import { applyCacheHeaders, CC_NO_STORE } from "../../middleware/cache-headers";
import { parsePaginationParams, PaginationError, applyPagination } from "../../utils/pagination";
import { disputeStore } from "../../services/disputeStore";

export const getDisputes = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const params = parsePaginationParams(req.query);
    const { id: invoice_id } = req.params;

    const rows: Dispute[] = disputeStore.list(invoice_id);
    const page = applyPagination(rows, "created_at", params);
    const body = { data: page.data, next_cursor: page.next_cursor, has_more: page.has_more };
    applyCacheHeaders(req, res, { cacheControl: CC_NO_STORE, body });
    res.json(body);
  } catch (error) {
    if (error instanceof PaginationError) {
      return res.status(400).json({ error: { message: error.message, code: "INVALID_PAGINATION" } });
    }
    next(error);
  }
};
