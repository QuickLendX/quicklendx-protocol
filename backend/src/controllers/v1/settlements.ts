import { Request, Response, NextFunction } from "express";
import { SettlementStatus } from "../../types/contract";
import { applyCacheHeaders, CC_LONG, CC_SHORT } from "../../middleware/cache-headers";
import { freshnessService } from "../../services/freshnessService";
import { PaginationError, parsePaginationParams } from "../../utils/pagination";
import { settlementOrchestrator } from "../../services/settlementOrchestrator";
import { assertSettlementId, assertInvoiceId } from "../../lib/entityId";

export const getSettlements = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const params = parsePaginationParams(req.query);

    const invoice_id = Array.isArray(req.query.invoice_id)
      ? req.query.invoice_id[0]
      : req.query.invoice_id;

    const status = Array.isArray(req.query.status)
      ? req.query.status[0]
      : req.query.status;

    const filters: {
      invoice_id?: string;
      status?: SettlementStatus;
    } = {};

    if (invoice_id) {
      filters.invoice_id = invoice_id as string;
      assertInvoiceId(invoice_id as string);
    }

    if (status) filters.status = status as SettlementStatus;

    const page = settlementOrchestrator.listPage({
      filters,
      limit: params.limit,
      cursor: params.cursor,
    });

    const body = {
      data: page.data,
      next_cursor: page.next_cursor,
      has_more: page.has_more,
      freshness: freshnessService.getFreshness(),
    };

    if (
      applyCacheHeaders(req, res, {
        cacheControl: CC_SHORT,
        body,
      })
    ) {
      res.status(304).end();
      return;
    }

    res.json(body);
  } catch (error) {
    if (error instanceof PaginationError) {
      return res.status(400).json({
        error: {
          message: error.message,
          code: "INVALID_PAGINATION",
        },
      });
    }

    next(error);
  }
};

export const getSettlementById = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    assertSettlementId(rawId);
    // Use the same whitespace-normalized identifier that the assertion checks.
    const id = rawId.trim();

    const settlement = settlementOrchestrator.getById(id);

    if (!settlement) {
      return res.status(404).json({
        error: {
          message: "Settlement not found",
          code: "SETTLEMENT_NOT_FOUND",
        },
      });
    }

    if (
      applyCacheHeaders(req, res, {
        cacheControl: CC_LONG,
        body: settlement,
      })
    ) {
      res.status(304).end();
      return;
    }

    res.json(settlement);
  } catch (error) {
    next(error);
  }
};
