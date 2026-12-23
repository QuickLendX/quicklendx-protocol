import express from "express";
import request from "supertest";
import { Bid, BidStatus } from "../types/contract";

const mockGetBidsForInvestor = jest.fn();

jest.mock("../services/bidStore", () => ({
  bidStore: {
    getBidsForInvestor: (...args: unknown[]) => mockGetBidsForInvestor(...args),
  },
}));

jest.mock("../middleware/api-key-auth", () => ({
  apiKeyAuthMiddleware: (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: {
          message: "Authentication required",
          code: "UNAUTHORIZED",
        },
      });
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      return res.status(401).json({
        error: {
          message: "Authentication required",
          code: "UNAUTHORIZED",
        },
      });
    }
    req.apiKey = {
      id: "key-1",
      created_by: token,
      name: "test-key",
    };
    return next();
  },
  optionalApiKeyAuth: (_req: any, _res: any, next: any) => next(),
}));

import bidRoutes from "../routes/v1/bids";

const INVESTOR_A = "GAXMFSADZVDXTJSLL3HZJFVYH4JGBQBMX3I2WGPKH3YKRXL7ZJXZK23Q";
const INVESTOR_B = "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K";

function makeBid(overrides: Partial<Bid> = {}): Bid {
  return {
    bid_id: "0x" + "a".repeat(64),
    invoice_id: "0x" + "1".repeat(64),
    investor: INVESTOR_A,
    bid_amount: "1000000",
    expected_return: "1100000",
    timestamp: 1700000000,
    status: BidStatus.Placed,
    expiration_timestamp: 1700086400,
    contract_version: 1,
    event_schema_version: 1,
    indexed_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/bids", bidRoutes);
  return app;
}

describe("GET /api/v1/bids/mine", () => {
  const app = buildApp();

  beforeEach(() => {
    mockGetBidsForInvestor.mockReset();
  });

  it("returns 401 when no API key is provided", async () => {
    const res = await request(app).get("/api/v1/bids/mine");

    expect(res.status).toBe(401);
    expect(mockGetBidsForInvestor).not.toHaveBeenCalled();
  });

  it("returns only the authenticated investor's bids with no-store cache header", async () => {
    const bid1 = makeBid({ bid_id: "0x" + "a".repeat(64), investor: INVESTOR_A });
    const bid2 = makeBid({
      bid_id: "0x" + "b".repeat(64),
      investor: INVESTOR_A,
      status: BidStatus.Accepted,
    });

    mockGetBidsForInvestor.mockImplementation(async (investor: string) => {
      if (investor === INVESTOR_A) {
        return { bids: [bid1, bid2], total: 2 };
      }
      return {
        bids: [makeBid({ bid_id: "0x" + "c".repeat(64), investor: INVESTOR_B })],
        total: 1,
      };
    });

    const res = await request(app)
      .get("/api/v1/bids/mine")
      .set("Authorization", `Bearer ${INVESTOR_A}`);

    expect(res.status).toBe(200);
    expect(mockGetBidsForInvestor).toHaveBeenCalledWith(INVESTOR_A, 50, 0);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body).toEqual({
      data: [bid1, bid2],
      pagination: {
        limit: 50,
        offset: 0,
        total: 2,
        has_more: false,
      },
    });
  });

  it("filters by status while keeping the page bound", async () => {
    const placedBid = makeBid({
      bid_id: "0x" + "a".repeat(64),
      status: BidStatus.Placed,
    });
    const withdrawnBid = makeBid({
      bid_id: "0x" + "b".repeat(64),
      status: BidStatus.Withdrawn,
    });

    mockGetBidsForInvestor.mockResolvedValue({
      bids: [placedBid, withdrawnBid],
      total: 2,
    });

    const res = await request(app)
      .get("/api/v1/bids/mine")
      .query({ status: BidStatus.Withdrawn, limit: 10, offset: 0 })
      .set("Authorization", `Bearer ${INVESTOR_A}`);

    expect(res.status).toBe(200);
    expect(mockGetBidsForInvestor).toHaveBeenCalledWith(INVESTOR_A, 10, 0);
    expect(res.body.data).toEqual([withdrawnBid]);
    expect(res.body.pagination).toEqual({
      limit: 10,
      offset: 0,
      total: 1,
      has_more: false,
    });
  });

  it("computes has_more accurately for paginated results", async () => {
    const bids = [
      makeBid({ bid_id: "0x" + "1".repeat(64) }),
      makeBid({ bid_id: "0x" + "2".repeat(64) }),
    ];
    mockGetBidsForInvestor.mockResolvedValue({ bids, total: 5 });

    const res = await request(app)
      .get("/api/v1/bids/mine")
      .query({ limit: 2, offset: 0 })
      .set("Authorization", `Bearer ${INVESTOR_A}`);

    expect(res.status).toBe(200);
    expect(mockGetBidsForInvestor).toHaveBeenCalledWith(INVESTOR_A, 2, 0);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.pagination).toEqual({
      limit: 2,
      offset: 0,
      total: 5,
      has_more: true,
    });
  });

  it("enforces limit (1-100), offset (>= 0), and valid status bounds", async () => {
    const overLimit = await request(app)
      .get("/api/v1/bids/mine")
      .query({ limit: 101 })
      .set("Authorization", `Bearer ${INVESTOR_A}`);
    expect(overLimit.status).toBe(400);

    const zeroLimit = await request(app)
      .get("/api/v1/bids/mine")
      .query({ limit: 0 })
      .set("Authorization", `Bearer ${INVESTOR_A}`);
    expect(zeroLimit.status).toBe(400);

    const negativeOffset = await request(app)
      .get("/api/v1/bids/mine")
      .query({ offset: -1 })
      .set("Authorization", `Bearer ${INVESTOR_A}`);
    expect(negativeOffset.status).toBe(400);

    const invalidStatus = await request(app)
      .get("/api/v1/bids/mine")
      .query({ status: "NotAStatus" })
      .set("Authorization", `Bearer ${INVESTOR_A}`);
    expect(invalidStatus.status).toBe(400);

    expect(mockGetBidsForInvestor).not.toHaveBeenCalled();
  });
});
