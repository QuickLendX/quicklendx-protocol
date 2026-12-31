import { Request, Response, NextFunction } from "express";
import { ReconciliationWorker } from "../../services/reconciliationWorker";
import { BackfillResult, DriftReport } from "../../types/reconciliation";
import { sendError, HttpError } from "../../middleware/http-error";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const CURSOR_PREFIX = "v1";

function encodeCursor(value: string): string {
  return Buffer.from(`${CURSOR_PREFIX}:${value}`).toString("base64url");
}

function decodeCursor(raw: string): string {
  const decoded = Buffer.from(raw, "base64url").toString("utf8");
  const separatorIndex = decoded.indexOf(":");
  if (separatorIndex < 0 || decoded.slice(0, separatorIndex) !== CURSOR_PREFIX) {
    throw new Error("bad cursor");
  }
  return decoded.slice(separatorIndex + 1);
}

function normalizeLimit(value: unknown): number | null {
  if (value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_LIMIT) return null;
  return parsed;
}

function compareReports(a: any, b: any): number {
  const left = String(a.id ?? "");
  const right = String(b.id ?? "");
  if (left < right) return -1;
  if (left > right) return 1;

  const leftTime = new Date(a.createdAt ?? a.created_at ?? 0).getTime();
  const rightTime = new Date(b.createdAt ?? b.created_at ?? 0).getTime();
  return leftTime - rightTime;
}

export const getDriftReports = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const limit = normalizeLimit(req.query.limit);
    if (limit === null) {
      return sendError(res, req, HttpError.badRequest("Invalid limit", "INVALID_LIMIT"));
    }

    let afterId: string | undefined;
    if (req.query.cursor !== undefined) {
      if (typeof req.query.cursor !== "string") {
        return sendError(res, req, HttpError.badRequest("Invalid cursor", "INVALID_CURSOR"));
      }

      try {
        afterId = decodeCursor(req.query.cursor);
      } catch {
        return sendError(res, req, HttpError.badRequest("Invalid cursor", "INVALID_CURSOR"));
      }
    }

    const reports = [...ReconciliationWorker.getAllReports()].sort(compareReports);
    const filtered = afterId
      ? reports.filter((report) => String((report as any).id ?? report.timestamp ?? "") > afterId)
      : reports;
    const page = filtered.slice(0, limit);
    const hasMore = filtered.length > limit;

    res.json({
      data: page,
      pagination: {
        limit,
        nextCursor: hasMore && page.length > 0 ? encodeCursor(String((page[page.length - 1] as any).id ?? "")) : null,
        hasMore,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const runReconciliation = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await ReconciliationWorker.runReconciliation();
    res.json(result);
  } catch (error) {
    next(error);
  }
};

export const triggerBackfill = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const report = ReconciliationWorker.getLatestReport();
    if (!report) {
      return sendError(res, req, HttpError.badRequest(
        "No drift report available. Run reconciliation first.",
        "NO_DRIFT_REPORT"
      ));
    }

    const result = await ReconciliationWorker.triggerBoundedBackfill(report);
    res.json(result);
  } catch (error) {
    next(error);
  }
};
