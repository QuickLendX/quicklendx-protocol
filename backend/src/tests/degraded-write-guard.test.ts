/**
 * Degraded-mode write guards on real routes (#3532).
 *
 * Mounts the real v1 bids, invoices, exports and webhooks routers with auth,
 * signature and controller boundaries stubbed out so the tests focus on the
 * degradedGuard policy applied to each write endpoint.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import express from "express";
import request from "supertest";
import { statusService } from "../services/statusService";

jest.mock("../middleware/api-key-auth", () => ({
  apiKeyAuthMiddleware: (req: any, _res: any, next: any) => {
    req.apiKey = { id: "key_test", created_by: "GTEST" };
    next();
  },
  optionalApiKeyAuth: (_req: any, _res: any, next: any) => next(),
  requireScopes: () => (_req: any, _res: any, next: any) => next(),
}));

jest.mock("../middleware/request-signing", () => ({
  requireSignature: (_req: any, _res: any, next: any) => next(),
}));

jest.mock("../middleware/userAuth", () => ({
  requireUserAuth: (_req: any, _res: any, next: any) => next(),
  getUser: () => "GTEST",
}));

jest.mock("../controllers/v1/bids", () => ({
  createBid: (_req: any, res: any) =>
    res.status(201).json({ data: { id: "bid_test" } }),
  getBids: (_req: any, res: any) => res.status(200).json({ data: [] }),
  getMyBids: (_req: any, res: any) => res.status(200).json({ data: [] }),
  getBidById: (_req: any, res: any) => res.status(200).json({ data: {} }),
  withdrawBid: (_req: any, res: any) => res.status(200).json({ data: {} }),
  getBestBid: (_req: any, res: any) => res.status(200).json({ data: {} }),
  getTopBids: (_req: any, res: any) => res.status(200).json({ data: [] }),
}));

jest.mock("../controllers/v1/invoices", () => ({
  getInvoices: (_req: any, res: any) => res.status(200).json({ data: [] }),
  getInvoiceById: (_req: any, res: any) =>
    res.status(200).json({ data: { id: "inv_test" } }),
  createInvoice: (_req: any, res: any) =>
    res.status(201).json({ data: { id: "inv_test" } }),
}));

jest.mock("../controllers/v1/invoice-activity", () => ({
  getInvoiceActivity: (_req: any, res: any) =>
    res.status(200).json({ data: [] }),
}));

jest.mock("../controllers/v1/disputes", () => ({
  getDisputes: (_req: any, res: any) => res.status(200).json({ data: [] }),
  createDispute: (_req: any, res: any) => res.status(201).json({ data: {} }),
}));

jest.mock("../controllers/v1/exports", () => ({
  requestExport: (_req: any, res: any) =>
    res.status(200).json({ url: "https://example.test/export" }),
  downloadExport: (_req: any, res: any) => res.status(200).json({}),
}));

jest.mock("../controllers/v1/webhooks", () => ({
  registerSubscriber: (_req: any, res: any) =>
    res.status(201).json({ subscriber_id: "sub_test" }),
  getSubscriber: (_req: any, res: any) => res.status(200).json({}),
  initiateRotation: (_req: any, res: any) => res.status(200).json({}),
  finalizeRotation: (_req: any, res: any) => res.status(200).json({}),
  cancelRotation: (_req: any, res: any) => res.status(200).json({}),
  ingestWebhook: (_req: any, res: any) => res.status(202).json({ accepted: true }),
}));

jest.mock("../middleware/webhook-verify", () => ({
  webhookVerifyMiddleware: (_req: any, _res: any, next: any) => next(),
  isWebhookIngestRequest: () => false,
}));

import bidRoutes from "../routes/v1/bids";
import invoiceRoutes from "../routes/v1/invoices";
import exportRoutes from "../routes/v1/exports";
import webhookRoutes from "../routes/v1/webhooks";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/bids", bidRoutes);
  app.use("/api/v1/invoices", invoiceRoutes);
  app.use("/api/v1/exports", exportRoutes);
  app.use("/api/v1/webhooks", webhookRoutes);
  return app;
}

const app = createApp();

const VALID_BID_BODY = {
  invoice_id:
    "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  bid_amount: "1000",
  expected_return: "1100",
  expiration_timestamp: 2000000000,
};

/** Set indexer lag relative to the default last-indexed ledger (100000). */
function setLag(lag: number) {
  statusService.updateLastIndexedLedger(100000);
  statusService.setMockCurrentLedger(100000 + lag);
}

describe("degradedGuard on real write routes (#3532)", () => {
  afterEach(() => {
    statusService.setMockCurrentLedger(null);
  });

  beforeEach(() => {
    setLag(0);
  });

  describe("POST /api/v1/bids", () => {
    it("returns 503 DEGRADED_MODE_CRITICAL at critical lag", async () => {
      setLag(200);

      const res = await request(app).post("/api/v1/bids").send(VALID_BID_BODY);

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE_CRITICAL");
    });

    it("returns 503 DEGRADED_MODE at warn lag", async () => {
      setLag(20);

      const res = await request(app).post("/api/v1/bids").send(VALID_BID_BODY);

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE");
    });

    it("accepts a valid bid when healthy", async () => {
      const res = await request(app).post("/api/v1/bids").send(VALID_BID_BODY);

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe("bid_test");
    });
  });

  describe("POST /api/v1/invoices", () => {
    it("returns 503 DEGRADED_MODE_CRITICAL at critical lag", async () => {
      setLag(200);

      const res = await request(app).post("/api/v1/invoices").send({});

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE_CRITICAL");
    });

    it("still serves GET /api/v1/invoices with 200 at critical lag", async () => {
      setLag(200);

      const res = await request(app).get("/api/v1/invoices");

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });
  });

  describe("POST /api/v1/exports/generate", () => {
    it("returns 503 DEGRADED_MODE_CRITICAL at critical lag", async () => {
      setLag(200);

      const res = await request(app).post("/api/v1/exports/generate").send({});

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE_CRITICAL");
    });

    it("allows the critical-only route at warn lag", async () => {
      setLag(20);

      const res = await request(app).post("/api/v1/exports/generate").send({});

      expect(res.status).toBe(200);
    });
  });

  describe("POST /api/v1/webhooks/subscribers", () => {
    it("returns 503 DEGRADED_MODE_CRITICAL at critical lag", async () => {
      setLag(200);

      const res = await request(app)
        .post("/api/v1/webhooks/subscribers")
        .send({});

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE_CRITICAL");
    });
  });
});
