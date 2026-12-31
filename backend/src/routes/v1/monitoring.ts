// @ts-nocheck
import { Router, Request, Response } from "express";
import { apiKeyAuth, AuthenticatedRequest } from "../../middleware/api-key-auth";
import { reconciliationRateLimitMiddleware } from "../../middleware/rate-limit";
import { statusService } from "../../services/statusService";
import {
  getInvariantCounters,
  getInvariantMetrics,
} from "../../services/invariantService";
import { webhookQueueService } from "../../services/webhookQueueService";
import { ReconciliationWorker } from "../../services/reconciliationWorker";
import { latencyTracker, DEFAULT_WINDOW_MS } from "../../services/latencyTracker";
import {
  getDatabaseStatus,
  getPingStats,
  pingDatabase,
} from "../../lib/database";
import { getSseConnectionMetrics } from "./stream";
import { sendError, HttpError } from "../../middleware/http-error";

const router = Router();
router.use(apiKeyAuth);

function getDatabasePingSnapshot() {
  const startedAt = Date.now();
  const success = pingDatabase();
  const databaseStatus = getDatabaseStatus();

  return {
    success,
    latencyMs: Date.now() - startedAt,
    attempts: 1,
    timestamp: new Date().toISOString(),
    state: success ? "healthy" : databaseStatus.state,
    errorCode: databaseStatus.lastErrorCode,
    consecutiveFailures: databaseStatus.consecutiveFailures,
  };
}

router.get("/db", async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const snapshot = getDatabasePingSnapshot();

    const diagnostics = {
      current: {
        success: snapshot.success,
        latencyMs: snapshot.latencyMs,
        attempts: snapshot.attempts,
        timestamp: snapshot.timestamp,
        state: snapshot.state,
      },
      error: snapshot.success
        ? null
        : {
            code: snapshot.errorCode ?? "PING_FAILED",
            type: "DatabaseError",
            severity: snapshot.errorCode === "BUSY_TIMEOUT" ? "warning" : "error",
            retryable: snapshot.errorCode !== "PERMISSION_DENIED",
          },
      statistics: {
        ...getPingStats(),
        consecutiveFailures: snapshot.consecutiveFailures,
      },
      metadata: {
        endpoint: "/api/v1/admin/monitoring/db",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
      },
    };

    res.status(snapshot.success ? 200 : 503).json(diagnostics);
  } catch {
    sendError(res, _req, HttpError.internal("Failed to run database diagnostics", "DB_DIAGNOSTICS_FAILED"));
  }
});

router.get("/db/metrics", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const snapshot = getDatabasePingSnapshot();
    const metrics = [
      {
        name: "qlx_db_ping_up",
        type: "gauge",
        value: snapshot.success ? 1 : 0,
        help: "Whether the database ping succeeded",
      },
      {
        name: "qlx_db_ping_latency_ms",
        type: "gauge",
        value: snapshot.latencyMs,
        help: "Duration of the latest database ping in milliseconds",
      },
      {
        name: "qlx_db_consecutive_failures",
        type: "gauge",
        value: snapshot.consecutiveFailures,
        help: "Number of consecutive database connection failures",
      },
    ];
    const lines = metrics.flatMap((metric) => [
      `# HELP ${metric.name} ${metric.help}`,
      `# TYPE ${metric.name} ${metric.type}`,
      `${metric.name} ${metric.value}`,
    ]);

    res.set("Content-Type", "text/plain; charset=utf-8");
    res.status(200).send(lines.join("\n") + "\n");
  } catch {
    sendError(res, _req, HttpError.internal("Failed to generate database metrics", "DB_METRICS_FAILED"));
  }
});

router.get("/health", (_req: AuthenticatedRequest, res: Response) => {
  type SubStatus = "ok" | "degraded" | "unavailable";
  let sss: SubStatus = "ok";
  let wqs: SubStatus = "ok";
  let iss: SubStatus = "ok";
  let sssFailed = false;
  let wqsFailed = false;
  let issFailed = false;

  try {
    void statusService.getLastIndexedLedger();
  } catch {
    sssFailed = true;
    sss = "unavailable";
  }

  try {
    void webhookQueueService.getStats();
  } catch {
    wqsFailed = true;
    wqs = "unavailable";
  }

  try {
    void getInvariantCounters();
  } catch {
    issFailed = true;
    iss = "unavailable";
  }

  type HealthStatus = "ok" | "degraded" | "unavailable" | "maintenance";
  let overall: HealthStatus = "ok";
  if (sssFailed || wqsFailed || issFailed) {
    overall = "unavailable";
  }

  if (statusService.isMaintenanceEnabled()) {
    overall = "maintenance";
  }

  res.json({
    status: overall,
    statusService: sss,
    webhookQueue: wqs,
    invariants: iss,
    timestamp: new Date().toISOString(),
  });
});

router.get("/cursor", async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const lastIndexedLedger = statusService.getLastIndexedLedger();
    const currentLedger = await statusService.getCurrentLedger();
    const ingestLag = currentLedger - lastIndexedLedger;

    res.json({
      lastIndexedLedger,
      currentLedger,
      ingestLag,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to read cursor";
    sendError(res, _req, HttpError.internal(message, "CURSOR_READ_ERROR"));
  }
});

router.get("/invariants", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const report = getInvariantCounters();
    if (report === null) {
      res.status(200).json({
        message: "No invariant report available yet",
        timestamp: new Date().toISOString(),
      });
      return;
    }
    res.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to compute invariants";
    sendError(res, _req, HttpError.internal(message, "INVARIANT_CHECK_ERROR"));
  }
});

router.get("/invariants/metrics", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const metrics = getInvariantMetrics();
    res.json(metrics);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to get metrics";
    sendError(res, _req, HttpError.internal(message, "INVARIANT_METRICS_ERROR"));
  }
});

router.get("/webhook", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const stats = webhookQueueService.getStats();
    res.json(stats);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to read webhook queue";
    sendError(res, _req, HttpError.internal(message, "WEBHOOK_QUEUE_ERROR"));
  }
});

router.post("/webhook", (req: AuthenticatedRequest, res: Response) => {
  const body = req.body;
  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as Record<string, unknown>).type !== "string" ||
    (body as Record<string, unknown>).type === ""
  ) {
    return sendError(res, req, HttpError.badRequest("Invalid request body", "INVALID_WEBHOOK_PAYLOAD"));
  }

  try {
    const payload = (body as Record<string, unknown>).payload;
    const event = webhookQueueService.enqueue(
      (body as Record<string, unknown>).type as string,
      payload
    );
    res.status(201).json({
      id: event.id,
      enqueuedAt: event.enqueuedAt,
    });
  } catch (err: any) {
    if (err.statusCode === 503) {
      return sendError(res, req, HttpError.serviceUnavailable(
        "Outbound webhook queue is full. Please retry later.",
        "WEBHOOK_QUEUE_FULL"
      ));
    }
    const message = err instanceof Error ? err.message : "Failed to enqueue webhook";
    sendError(res, req, HttpError.internal(message, "WEBHOOK_ENQUEUE_ERROR"));
  }
});

router.post("/webhook/:id/success", (req: AuthenticatedRequest, res: Response) => {
  const id = req.params["id"] as string;
  if (!id) {
    return sendError(res, req, HttpError.badRequest("Missing webhook id", "MISSING_WEBHOOK_ID"));
  }

  try {
    const ok = webhookQueueService.markSuccess(id);
    res.json({ id, outcome: ok ? "success" : "not_found_or_already_resolved" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to mark webhook success";
    sendError(res, req, HttpError.internal(message, "WEBHOOK_OUTCOME_ERROR"));
  }
});

router.post("/webhook/:id/fail", (req: AuthenticatedRequest, res: Response) => {
  const id = req.params["id"] as string;
  if (!id) {
    return sendError(res, req, HttpError.badRequest("Missing webhook id", "MISSING_WEBHOOK_ID"));
  }

  try {
    const ok = webhookQueueService.markFailed(id);
    res.json({ id, outcome: ok ? "failed" : "not_found_or_already_resolved" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to mark webhook failed";
    sendError(res, req, HttpError.internal(message, "WEBHOOK_OUTCOME_ERROR"));
  }
});

// Reconciliation metrics endpoint
router.get("/reconciliation", async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const latest = ReconciliationWorker.getLatestReport();
    res.json({ latest });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to read reconciliation";
    sendError(res, _req, HttpError.internal(message, "RECONCILIATION_READ_ERROR"));
  }
});

/**
 * GET /api/v1/admin/monitoring/latency
 *
 * Returns p50 / p95 / p99 latencies per normalised route over the last
 * `windowMs` milliseconds (default: 5 minutes).
 *
 * Query parameters:
 *   windowMs  (optional) Override rolling window width in ms (min: 1000, max: 3600000).
 *
 * Response shape:
 *   {
 *     routes: Array<{
 *       route: string;       // Normalised route key (e.g. /api/v1/invoices/:id)
 *       count: number;       // Samples in window
 *       p50: number | null;  // ms
 *       p95: number | null;  // ms
 *       p99: number | null;  // ms
 *       min: number | null;  // ms
 *       max: number | null;  // ms
 *       windowMs: number;
 *     }>;
 *     windowMs: number;
 *     totalRoutes: number;
 *     maxRoutes: number;
 *     overflowed: boolean;
 *     generatedAt: string;   // ISO timestamp
 *   }
 */
router.get("/latency", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const rawWindow = Number((_req.query as Record<string, unknown>).windowMs);
    const windowMs =
      Number.isFinite(rawWindow) && rawWindow >= 1_000 && rawWindow <= 3_600_000
        ? rawWindow
        : DEFAULT_WINDOW_MS;

    const stats = latencyTracker.getStats(windowMs);
    res.json(stats);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to compute latency stats";
    sendError(res, _req, HttpError.internal(message, "LATENCY_STATS_ERROR"));
  }
});

/**
 * GET /api/v1/admin/monitoring/sse
 *
 * Returns live SSE connection counts: total and per-user breakdown.
 */
router.get("/sse", (_req: AuthenticatedRequest, res: Response) => {
  try {
    const metrics = getSseConnectionMetrics();
    res.json(metrics);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to read SSE metrics";
    sendError(res, _req, HttpError.internal(message, "SSE_METRICS_ERROR"));
  }
});

export default router;
