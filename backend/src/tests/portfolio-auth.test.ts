import express from "express";
import request from "supertest";
import portfolioRouter from "../routes/v1/portfolio";
import { MOCK_PORTFOLIO } from "../controllers/v1/portfolio";
import { setApiKeyVerifier } from "../middleware/api-key-auth";
import { ApiKey } from "../models/api-key";

const INVESTOR_A = "G" + "A".repeat(55);
const INVESTOR_B = "G" + "B".repeat(55);
const ADMIN_OWNER = "G" + "C".repeat(55);

function makeKey(created_by: string, scopes: string[], id: string): ApiKey {
  return {
    id,
    key_hash: `hash-${id}`,
    key_prefix: `qlx_${id}`,
    name: `test-${id}`,
    scopes,
    created_by,
    created_at: "2026-01-01T00:00:00.000Z",
    revoked_at: null,
    expires_at: null,
    last_used_at: null,
    rate_limit_rpm: 100,
    usage_count: 0,
  };
}

const KEYS: Record<string, ApiKey> = {
  "key-investor-a": makeKey(INVESTOR_A, ["read:invoices"], "inv-a"),
  "key-support": makeKey(ADMIN_OWNER, ["read:*"], "support"),
  "key-admin": makeKey(ADMIN_OWNER, ["admin:*"], "admin"),
};

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/portfolio", portfolioRouter);
  return app;
}

describe("GET /api/v1/portfolio auth and scoping", () => {
  const app = createApp();
  const originalPortfolio = [...MOCK_PORTFOLIO];

  beforeAll(() => {
    setApiKeyVerifier(async (key) => KEYS[key] ?? null);
    MOCK_PORTFOLIO.length = 0;
    MOCK_PORTFOLIO.push(
      {
        id: "0xport_a1",
        investor: INVESTOR_A,
        invoice_id: "0x" + "1".repeat(64),
        invested_amount: "1000",
        expected_return: "100",
        status: "Active",
        invested_at: 1700000002,
      },
      {
        id: "0xport_b1",
        investor: INVESTOR_B,
        invoice_id: "0x" + "2".repeat(64),
        invested_amount: "2000",
        expected_return: "200",
        status: "Active",
        invested_at: 1700000001,
      }
    );
  });

  afterAll(() => {
    setApiKeyVerifier(null);
    MOCK_PORTFOLIO.length = 0;
    MOCK_PORTFOLIO.push(...originalPortfolio);
  });

  it("returns 401 when no API key is provided", async () => {
    const res = await request(app).get("/api/v1/portfolio");
    expect(res.status).toBe(401);
  });

  it("returns 401 for an invalid API key", async () => {
    const res = await request(app)
      .get("/api/v1/portfolio")
      .set("X-API-Key", "invalid-key");
    expect(res.status).toBe(401);
  });

  it("returns the caller's own portfolio when no investor param is given", async () => {
    const res = await request(app)
      .get("/api/v1/portfolio")
      .set("X-API-Key", "key-investor-a");

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].investor).toBe(INVESTOR_A);
  });

  it("returns an empty page when a non-admin requests a foreign investor", async () => {
    const res = await request(app)
      .get(`/api/v1/portfolio?investor=${INVESTOR_B}`)
      .set("X-API-Key", "key-investor-a");

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.next_cursor).toBeNull();
    expect(res.body.has_more).toBe(false);
  });

  it("allows support role (read:*) to read any investor", async () => {
    const res = await request(app)
      .get(`/api/v1/portfolio?investor=${INVESTOR_B}`)
      .set("X-API-Key", "key-support");

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].investor).toBe(INVESTOR_B);
  });

  it("allows super_admin role (admin:*) to read any investor", async () => {
    const res = await request(app)
      .get(`/api/v1/portfolio?investor=${INVESTOR_A}`)
      .set("X-API-Key", "key-admin");

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].investor).toBe(INVESTOR_A);
  });

  it("rejects invalid investor address or out-of-range limit with 400", async () => {
    const badInvestor = await request(app)
      .get("/api/v1/portfolio?investor=not-a-stellar-key")
      .set("X-API-Key", "key-investor-a");
    expect(badInvestor.status).toBe(400);

    const badLimit = await request(app)
      .get("/api/v1/portfolio?limit=101")
      .set("X-API-Key", "key-investor-a");
    expect(badLimit.status).toBe(400);
  });
});
