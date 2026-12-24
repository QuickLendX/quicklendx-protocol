import { Router } from "express";
import apiKeyRoutes from "./api-keys";
import invoiceRoutes from "./invoices";
import disputeRoutes from "./disputes";
import bidRoutes from "./bids";
import settlementRoutes from "./settlements";
import portfolioRoutes from "./portfolio";
import testErrorRoutes from "./test-errors";
import webhookRoutes from "./webhooks";
import exportRoutes from "./exports";
import notificationRoutes from "./notifications";
import adminRoutes from "./admin";
import monitoringRoutes from "./monitoring";
import reconciliationRoutes from "./reconciliation";
import streamRoutes from "./stream";
import authRoutes from "./auth";
import kycRoutes from "./kyc";
import txRoutes from "./tx";
import { lagMonitor } from "../../services/lagMonitor";
import { degradedGuard } from "../../middleware/degraded-guard";
import { eventProcessor } from "../../services/eventProcessor";
import {
  DefaultEventValidator,
  getStableEventId,
  validateEventBatch,
  EventValidationResult,
  SorobanEvent,
} from "../../services/eventValidator";
import { FileRawEventStore } from "../../services/rawEventStore";
import { eventIdLedger } from "../../services/eventIdLedger";
import { getRateLimitPolicies } from "../../middleware/rate-limit";
import { eventIngestLimits } from "../../middleware/event-ingest-limits";

const router = Router();
const rawEventStore = new FileRawEventStore(new DefaultEventValidator());

router.use("/auth", authRoutes);
router.use("/stream", streamRoutes);
router.use("/api-keys", apiKeyRoutes);
router.use("/invoices", invoiceRoutes);
router.use("/disputes", disputeRoutes);
router.use("/bids", bidRoutes);
router.use("/settlements", settlementRoutes);
// FIX: portfolioRoutes was imported but never mounted – /portfolio always returned 404.
// This was a drift between openapi.yaml (which documents /portfolio) and the live routes.
router.use("/portfolio", portfolioRoutes);
router.use("/kyc", kycRoutes);
// Gate test-error routes to non-production only to prevent detail leakage and
// to eliminate the process.env.NODE_ENV mutation race condition (issue #3216).
if (process.env.NODE_ENV !== "production") {
  router.use("/test-errors", testErrorRoutes);
}
router.use("/webhooks", webhookRoutes);
router.use("/notifications", notificationRoutes);
router.use("/exports", exportRoutes);
router.use("/admin", adminRoutes);
router.use("/admin/monitoring", monitoringRoutes);
router.use("/reconciliation", reconciliationRoutes);
router.use("/tx", txRoutes);

// ---------------------------------------------------------------------------
// System status endpoint
// Returns the current lag status including degradation level and thresholds.
// ---------------------------------------------------------------------------
router.get("/status", async (req, res, next) => {
  try {
    const lagStatus = await lagMonitor.getLagStatus();
    res.json({
      ...lagStatus,
      rateLimits: getRateLimitPolicies(),
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Demo write endpoint – gated by degradedGuard (warn + critical)
// In a real system this would be a bid placement, settlement trigger, etc.
// ---------------------------------------------------------------------------
router.post(
  "/write-action",
  degradedGuard(),
  (req, res) => {
    res.status(201).json({ success: true, message: "Write action accepted" });
  }
);

// ---------------------------------------------------------------------------
// Demo critical-only gated endpoint
// Only blocked when lag >= criticalThreshold.
// ---------------------------------------------------------------------------
router.post(
  "/critical-action",
  degradedGuard({ criticalOnly: true }),
  (req, res) => {
    res.status(201).json({ success: true, message: "Critical action accepted" });
  }
);

// Event processing endpoint (for indexer to post events)
router.post("/events", ...eventIngestLimits, async (req, res) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];
    const validation = validateEventBatch(events);

    if (validation.errors) {
      res.status(400).json({
        success: false,
        processed: 0,
        results: validation.errors.map((error) => ({
          status: "rejected",
          error,
        })),
      });
      return;
    }

    const response: Array<{
      index: number;
      id?: string;
      type?: string;
      status: "processed" | "duplicate" | "rejected" | "failed";
      errors?: string[];
      error?: string;
    }> = [];

    for (let i = 0; i < events.length; i++) {
      const result = validation.results[i] as EventValidationResult;

      if (!result.success) {
        response.push({
          index: i,
          status: "rejected",
          errors: result.errors,
        });
        continue;
      }

      const event = result.data;
      const eventId = getStableEventId(event);

      const claimResult = await eventIdLedger.claim(eventId);
      if (claimResult === "duplicate") {
        response.push({
          index: i,
          id: eventId,
          type: event.type,
          status: "duplicate",
        });
        continue;
      }

      try {
        await eventProcessor.processEvent(event);
      } catch (processErr) {
        await eventIdLedger.release(eventId);
        response.push({
          index: i,
          id: eventId,
          type: event.type,
          status: "failed",
          error: "Processing failed",
        });
        continue;
      }

      await eventIdLedger.complete(eventId);

      try {
        await rawEventStore.storeEvents([event as SorobanEvent]);
        response.push({
          index: i,
          id: eventId,
          type: event.type,
          status: "processed",
        });
      } catch (archiveErr) {
        // Processing succeeded, so claim is NOT released to prevent re-processing on retry.
        response.push({
          index: i,
          id: eventId,
          type: event.type,
          status: "failed",
          error: "Processing failed",
        });
      }
    }

    const hasRejected = response.some((r) => r.status === "rejected");
    const hasFailed = response.some((r) => r.status === "failed");
    const hasProcessed = response.some((r) => r.status === "processed" || r.status === "duplicate");
    const processed = response.filter((r) => r.status === "processed").length;

    // Mixed batch (some valid, some invalid) → 400
    // All invalid or any processing failure → 500
    // All valid and processed → 200
    const status = (hasRejected && hasProcessed) ? 400
      : (hasRejected || hasFailed) ? 500
      : 200;

    res.status(status).json({
      success: !hasRejected && !hasFailed,
      processed,
      results: response,
    });
  } catch (error) {
    console.error("Error processing events:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// V1 Health check
router.get("/health", (req, res) => {
  res.json({
    status: "ok",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
  });
});

export { rawEventStore, eventIdLedger };
export default router;
