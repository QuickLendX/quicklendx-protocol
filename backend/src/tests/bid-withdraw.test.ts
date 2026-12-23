import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import express from "express";
import request from "supertest";
import { Bid, BidStatus } from "../types/contract";
import { computeETag, CC_NO_STORE } from "../middleware/cache-headers";
import { bidStore } from "../services/bidStore";
import { lagMonitor } from "../services/lagMonitor";
import { auditService } from "../services/auditService";

// Mock auth and signature middleware so route-level tests focus on
// ownership, state, If-Match, validation, and degradedGuard behaviour.
jest.mock("../middleware/api-key-auth", () => ({
  apiKeyAuthMiddleware: (req: any, res: any, next: any) => {
    const actor = req.headers["x-test-actor"];
    if (!actor) {
      return res.status(401).json({
        error: { message: "Authentication required", code: "UNAUTHORIZED" },
      });
    }
    req.apiKey = { id: "key_test", created_by: String(actor) };
    next();
  },
  optionalApiKeyAuth: (_req: any, _res: any, next: any) => next(),
}));

jest.mock("../middleware/request-signing", () => ({
  requireSignature: (_req: any, _res: any, next: any) => next(),
}));

import bidRoutes from "../routes/v1/bids";

const VALID_BID_ID =
  "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890";
const OWNER = "GBOWNER1111111111111111111111111111111111111111111111111";
const OTHER = "GBOTHER2222222222222222222222222222222222222222222222222";

function makeBid(overrides: Partial<Bid> = {}): Bid {
  return {
    bid_id: VALID_BID_ID,
    invoice_id:
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    investor: OWNER,
    bid_amount: "1000",
    expected_return: "1100",
    timestamp: 1700000000,
    status: BidStatus.Placed,
    expiration_timestamp: 1700086400,
    contract_version: 1,
    event_schema_version: 1,
    indexed_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/bids", bidRoutes);
  return app;
}

describe("POST /api/v1/bids/:bidId/withdraw and GET /api/v1/bids/:bidId", () => {
  const app = createApp();
  let getBidByIdSpy: jest.SpiedFunction<typeof bidStore.getBidById>;
  let updateBidStatusSpy: jest.SpiedFunction<typeof bidStore.updateBidStatus>;
  let getLagStatusSpy: jest.SpiedFunction<typeof lagMonitor.getLagStatus>;
  let auditAppendSpy: jest.SpiedFunction<typeof auditService.append>;

  beforeEach(() => {
    jest.restoreAllMocks();
    getBidByIdSpy = jest.spyOn(bidStore, "getBidById");
    updateBidStatusSpy = jest.spyOn(bidStore, "updateBidStatus");
    getLagStatusSpy = jest.spyOn(lagMonitor, "getLagStatus").mockResolvedValue({
      lag: 0,
      warnThreshold: 50,
      criticalThreshold: 200,
      level: "NONE",
      isDegraded: false,
      isCritical: false,
    } as any);
    auditAppendSpy = jest.spyOn(auditService, "append").mockReturnValue({} as any);
  });

  describe("GET /api/v1/bids/:bidId", () => {
    it("returns 200 with ETag and Cache-Control: no-store for the owner", async () => {
      const bid = makeBid();
      getBidByIdSpy.mockResolvedValue(bid);

      const res = await request(app)
        .get(`/api/v1/bids/${VALID_BID_ID}`)
        .set("x-test-actor", OWNER);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: bid });
      expect(res.headers["cache-control"]).toBe(CC_NO_STORE);
      expect(res.headers["etag"]).toBe(computeETag(JSON.stringify({ data: bid })));
    });

    it("returns 404 for a non-owner so bid existence is not leaked", async () => {
      getBidByIdSpy.mockResolvedValue(makeBid());

      const res = await request(app)
        .get(`/api/v1/bids/${VALID_BID_ID}`)
        .set("x-test-actor", OTHER);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("BID_NOT_FOUND");
    });

    it("returns 400 for an invalid (non-hex) bidId", async () => {
      const res = await request(app)
        .get("/api/v1/bids/not-a-hex-id")
        .set("x-test-actor", OWNER);

      expect(res.status).toBe(400);
    });
  });

  describe("POST /api/v1/bids/:bidId/withdraw", () => {
    it("allows the owner to withdraw a Placed bid with matching If-Match (200) and audits it", async () => {
      const placedBid = makeBid({ status: BidStatus.Placed });
      const withdrawnBid = makeBid({ status: BidStatus.Withdrawn });
      getBidByIdSpy.mockResolvedValue(placedBid);
      updateBidStatusSpy.mockResolvedValue(withdrawnBid);

      const currentETag = computeETag(JSON.stringify({ data: placedBid }));

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OWNER)
        .set("If-Match", currentETag);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: withdrawnBid });
      expect(res.headers["cache-control"]).toBe(CC_NO_STORE);
      const expectedNewETag = computeETag(JSON.stringify({ data: withdrawnBid }));
      expect(res.headers["etag"]).toBe(expectedNewETag);
      expect(res.headers["etag"]).not.toBe(currentETag);

      expect(updateBidStatusSpy).toHaveBeenCalledWith(
        VALID_BID_ID,
        BidStatus.Withdrawn,
        OWNER
      );
      expect(auditAppendSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actor: OWNER,
          operation: "BID_WITHDRAW",
          success: true,
        })
      );
    });

    it("returns 404 when a non-owner attempts to withdraw", async () => {
      getBidByIdSpy.mockResolvedValue(makeBid({ status: BidStatus.Placed }));

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OTHER)
        .set("If-Match", '"any-etag"');

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("BID_NOT_FOUND");
      expect(updateBidStatusSpy).not.toHaveBeenCalled();
    });

    it("returns 409 INVALID_BID_STATE when the bid is already Accepted", async () => {
      const acceptedBid = makeBid({ status: BidStatus.Accepted });
      getBidByIdSpy.mockResolvedValue(acceptedBid);
      const etag = computeETag(JSON.stringify({ data: acceptedBid }));

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OWNER)
        .set("If-Match", etag);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("INVALID_BID_STATE");
      expect(updateBidStatusSpy).not.toHaveBeenCalled();
    });

    it("returns 428 PRECONDITION_REQUIRED when If-Match header is missing", async () => {
      getBidByIdSpy.mockResolvedValue(makeBid({ status: BidStatus.Placed }));

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OWNER);

      expect(res.status).toBe(428);
      expect(res.body.error.code).toBe("PRECONDITION_REQUIRED");
      expect(updateBidStatusSpy).not.toHaveBeenCalled();
    });

    it("returns 412 PRECONDITION_FAILED when If-Match ETag is stale", async () => {
      getBidByIdSpy.mockResolvedValue(makeBid({ status: BidStatus.Placed }));

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OWNER)
        .set("If-Match", '"stale-etag-value"');

      expect(res.status).toBe(412);
      expect(res.body.error.code).toBe("PRECONDITION_FAILED");
      expect(updateBidStatusSpy).not.toHaveBeenCalled();
    });

    it("returns 503 when the indexer is degraded", async () => {
      getLagStatusSpy.mockResolvedValue({
        lag: 120,
        warnThreshold: 50,
        criticalThreshold: 200,
        level: "WARN",
        isDegraded: true,
        isCritical: false,
      } as any);

      const res = await request(app)
        .post(`/api/v1/bids/${VALID_BID_ID}/withdraw`)
        .set("x-test-actor", OWNER)
        .set("If-Match", '"any-etag"');

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("DEGRADED_MODE");
      expect(getBidByIdSpy).not.toHaveBeenCalled();
      expect(updateBidStatusSpy).not.toHaveBeenCalled();
    });
  });
});
