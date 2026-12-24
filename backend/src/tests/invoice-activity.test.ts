/**
 * invoice-activity.test.ts
 *
 * Coverage for GET /api/v1/invoices/:id/activity:
 *  - timeline ordering across invoice / bid / settlement sources
 *  - cursor continuation without duplicates or gaps
 *  - owner vs investor vs anonymous visibility (per-investor amounts redacted
 *    for anonymous callers, non-owner investors scoped to their own bids)
 *  - foreign tenant and missing invoice → 404 (no existence leak)
 *  - types[] filtering
 *  - cursor scope binding (a cursor cannot be replayed across tenant views)
 *
 * Stores are module-mocked; the route, validators, pagination utilities and
 * cache-header policy run for real.
 */

jest.mock("../services/invoiceStore", () => ({
  invoiceStore: { findInvoiceById: jest.fn(), listPage: jest.fn() },
}));

jest.mock("../services/bidStore", () => ({
  bidStore: { getAllBidsForInvoice: jest.fn() },
  BidStore: {},
}));

jest.mock("../services/settlementOrchestrator", () => ({
  settlementOrchestrator: { list: jest.fn(), listPage: jest.fn() },
}));

import express from "express";
import request from "supertest";
import invoiceRoutes from "../routes/v1/invoices";
import { setApiKeyVerifier } from "../middleware/api-key-auth";
import { errorHandler } from "../middleware/error-handler";
import { invoiceStore } from "../services/invoiceStore";
import { bidStore } from "../services/bidStore";
import { settlementOrchestrator } from "../services/settlementOrchestrator";

// ─── Fixtures ────────────────────────────────────────────────────────────────

const INVOICE_ID = "0x" + "ab".repeat(32);
const BUSINESS = "GBUSINESS00000000000000000000000000000000000000000000A";
const INVESTOR_A = "GINVESTOR000000000000000000000000000000000000000000000A";
const INVESTOR_B = "GINVESTOR000000000000000000000000000000000000000000000B";
const FOREIGN_TENANT = "GFOREIGN00000000000000000000000000000000000000000000F";

const TOKEN_OWNER = "qlx_owner_key";
const TOKEN_INVESTOR_A = "qlx_investor_a_key";
const TOKEN_INVESTOR_B = "qlx_investor_b_key";
const TOKEN_FOREIGN = "qlx_foreign_key";

const INVOICE = {
  id: INVOICE_ID,
  business: BUSINESS,
  amount: "100000",
  currency: "USDC",
  due_date: 1893456000,
  status: "Verified",
  description: "fixture",
  category: "Services",
  tags: [],
  metadata: {},
  created_at: 1760000000,
  updated_at: 1760000500,
};

const BID_A_PLACED = {
  bid_id: "0x" + "aa".repeat(32),
  invoice_id: INVOICE_ID,
  investor: INVESTOR_A,
  bid_amount: "90000",
  expected_return: "100000",
  timestamp: 1770000000,
  status: "Placed",
  expiration_timestamp: 1780000000,
};

const BID_B_PLACED = {
  bid_id: "0x" + "bb".repeat(32),
  invoice_id: INVOICE_ID,
  investor: INVESTOR_B,
  bid_amount: "80000",
  expected_return: "95000",
  timestamp: 1770000100,
  status: "Placed",
  expiration_timestamp: 1780000100,
};

const BID_A_WITHDRAWN = {
  bid_id: "0x" + "cc".repeat(32),
  invoice_id: INVOICE_ID,
  investor: INVESTOR_A,
  bid_amount: "70000",
  expected_return: "75000",
  timestamp: 1770000050,
  status: "Withdrawn",
  expiration_timestamp: 1780000050,
};

const SETTLEMENT_PAID = {
  id: "stl_01ARZ3NDEKTSV4RRFFQ69G5FA1",
  invoice_id: INVOICE_ID,
  amount: "100000",
  payer: BUSINESS,
  recipient: INVESTOR_A,
  timestamp: 1790000000,
  status: "Paid",
};

const ALL_BIDS = [BID_A_PLACED, BID_B_PLACED, BID_A_WITHDRAWN];

// ─── App & verifier wiring ──────────────────────────────────────────────────

const app = express();
app.use(express.json());
app.use("/api/v1/invoices", invoiceRoutes);
// Mirror the production error mapping (assertInvoiceId → 400 INVALID_ENTITY_ID).
app.use(errorHandler);

beforeAll(() => {
  setApiKeyVerifier(async (token: string) => {
    const tenants: Record<string, string> = {
      [TOKEN_OWNER]: BUSINESS,
      [TOKEN_INVESTOR_A]: INVESTOR_A,
      [TOKEN_INVESTOR_B]: INVESTOR_B,
      [TOKEN_FOREIGN]: FOREIGN_TENANT,
    };
    const tenant = tenants[token];
    return tenant
      ? ({
          id: `key-${tenant}`,
          created_by: tenant,
          scopes: ["read:invoices", "read:bids"],
        } as any)
      : null;
  });
});

afterAll(() => {
  setApiKeyVerifier(null);
});

beforeEach(() => {
  (invoiceStore.findInvoiceById as jest.Mock).mockImplementation(
    (id: string) => (id === INVOICE_ID ? INVOICE : undefined)
  );
  (bidStore.getAllBidsForInvoice as jest.Mock).mockResolvedValue(ALL_BIDS);
  (settlementOrchestrator.list as jest.Mock).mockReturnValue([SETTLEMENT_PAID]);
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("GET /api/v1/invoices/:id/activity", () => {
  it("returns one correctly ordered timeline across all sources", async () => {
    const res = await request(app).get(`/api/v1/invoices/${INVOICE_ID}/activity`);

    expect(res.status).toBe(200);
    // 2 invoice entries + 4 bid entries (3 placed + 1 withdrawn) + 2 settlement entries.
    expect(res.body.data).toHaveLength(8);

    const atValues = res.body.data.map((e: any) => e.at);
    const sortedDesc = [...atValues].sort((a: number, b: number) => b - a);
    expect(atValues).toEqual(sortedDesc);

    const types = res.body.data.map((e: any) => e.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "invoice.created",
        "invoice.status",
        "bid.placed",
        "bid.withdrawn",
        "settlement.recorded",
        "settlement.paid",
      ])
    );

    // Tiebreak stability: entries sharing `at` are ordered by composite id ASC.
    const placedIds = res.body.data
      .filter((e: any) => e.at === 1770000000)
      .map((e: any) => e.id);
    expect(placedIds).toEqual([...placedIds].sort());
  });

  it("continues pagination via the cursor without duplicates or gaps", async () => {
    const seenIds: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    // Walk the whole timeline two entries at a time.
    for (;;) {
      const url =
        `/api/v1/invoices/${INVOICE_ID}/activity?limit=2` +
        (cursor ? `&cursor=${cursor}` : "");
      const page = await request(app).get(url);
      expect(page.status).toBe(200);

      expect(page.body.data.length).toBeGreaterThan(0);
      page.body.data.forEach((e: any) => seenIds.push(e.id));
      pages += 1;

      cursor = page.body.next_cursor;
      if (!cursor) {
        expect(page.body.has_more).toBe(false);
        break;
      }
      expect(page.body.has_more).toBe(true);
      // Cursor pagination must make progress, never loop.
      expect(pages).toBeLessThan(10);
    }

    expect(pages).toBe(4);
    expect(seenIds).toHaveLength(8);
    expect(new Set(seenIds).size).toBe(seenIds.length);
  });

  it("shows the owner every bid with amounts and investor actors", async () => {
    const res = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity`)
      .set("Authorization", `Bearer ${TOKEN_OWNER}`);

    expect(res.status).toBe(200);
    const placed = res.body.data.filter((e: any) => e.type === "bid.placed");
    expect(placed).toHaveLength(3);
    placed.forEach((e: any) => {
      expect([INVESTOR_A, INVESTOR_B]).toContain(e.actor);
      expect(e.data.bid_amount).toBeDefined();
      expect(e.data.expected_return).toBeDefined();
    });

    // Authenticated views are private and carry an ETag.
    expect(String(res.headers["cache-control"])).toMatch(/^private/);
    expect(res.headers.etag).toBeDefined();
  });

  it("scopes a non-owner investor to their own bids only", async () => {
    const res = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity`)
      .set("Authorization", `Bearer ${TOKEN_INVESTOR_B}`);

    expect(res.status).toBe(200);
    const bidEntries = res.body.data.filter((e: any) => e.type.startsWith("bid."));
    expect(bidEntries).toHaveLength(1);
    expect(bidEntries[0].actor).toBe(INVESTOR_B);
    expect(bidEntries[0].data.bid_amount).toBe("80000");

    // Invoice and settlement entries are still part of the timeline.
    const types = res.body.data.map((e: any) => e.type);
    expect(types).toContain("invoice.created");
    expect(types).toContain("settlement.paid");

    expect(String(res.headers["cache-control"])).toMatch(/^private/);
  });

  it("redacts per-investor amounts and actors for anonymous callers", async () => {
    const res = await request(app).get(`/api/v1/invoices/${INVOICE_ID}/activity`);

    expect(res.status).toBe(200);
    const placed = res.body.data.filter((e: any) => e.type.startsWith("bid."));
    expect(placed.length).toBeGreaterThanOrEqual(3);
    placed.forEach((e: any) => {
      expect(e.actor).toBeNull();
      expect(e.data.bid_amount).toBeUndefined();
      expect(e.data.expected_return).toBeUndefined();
    });

    // Settlement amounts stay public (mirrors GET /settlements).
    const recorded = res.body.data.find((e: any) => e.type === "settlement.recorded");
    expect(recorded.data.amount).toBe("100000");

    // Public view remains publicly cacheable with an ETag.
    expect(String(res.headers["cache-control"])).toMatch(/^public/);
    expect(res.headers.etag).toBeDefined();
  });

  it("returns 404 for a foreign tenant without bids on the invoice", async () => {
    const res = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity`)
      .set("Authorization", `Bearer ${TOKEN_FOREIGN}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("INVOICE_NOT_FOUND");
  });

  it("returns 404 for a missing invoice", async () => {
    const res = await request(app).get(
      `/api/v1/invoices/${"0x" + "ff".repeat(32)}/activity`
    );
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("INVOICE_NOT_FOUND");
  });

  it("filters the timeline by types[]", async () => {
    const single = await request(app).get(
      `/api/v1/invoices/${INVOICE_ID}/activity?types=bid.placed`
    );
    expect(single.status).toBe(200);
    expect(single.body.data).toHaveLength(3);
    expect(
      single.body.data.every((e: any) => e.type === "bid.placed")
    ).toBe(true);

    const repeated = await request(app).get(
      `/api/v1/invoices/${INVOICE_ID}/activity?types=bid.placed&types=settlement.paid`
    );
    expect(repeated.status).toBe(200);
    expect(repeated.body.data).toHaveLength(4);

    const investorScoped = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity?types=bid.placed`)
      .set("Authorization", `Bearer ${TOKEN_INVESTOR_A}`);
    expect(investorScoped.status).toBe(200);
    expect(investorScoped.body.data).toHaveLength(2);
    expect(
      investorScoped.body.data.every((e: any) => e.actor === INVESTOR_A)
    ).toBe(true);
  });

  it("rejects a cursor replayed across tenant views", async () => {
    // Cursor minted for investor B's scoped view.
    const scoped = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity?limit=1`)
      .set("Authorization", `Bearer ${TOKEN_INVESTOR_B}`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.next_cursor).toBeTruthy();

    // Replayed by investor A → scope mismatch → 400.
    const crossTenant = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity?cursor=${scoped.body.next_cursor}`)
      .set("Authorization", `Bearer ${TOKEN_INVESTOR_A}`);
    expect(crossTenant.status).toBe(400);
    expect(crossTenant.body.error.code).toBe("INVALID_PAGINATION");

    // Replayed anonymously against the public view → same rejection.
    const anonymous = await request(app)
      .get(`/api/v1/invoices/${INVOICE_ID}/activity?cursor=${scoped.body.next_cursor}`);
    expect(anonymous.status).toBe(400);
    expect(anonymous.body.error.code).toBe("INVALID_PAGINATION");
  });

  it("rejects a malformed cursor and limit=0 with INVALID_PAGINATION", async () => {
    const badCursor = await request(app).get(
      `/api/v1/invoices/${INVOICE_ID}/activity?cursor=not-a-cursor!@#`
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.code).toBe("INVALID_PAGINATION");

    const zeroLimit = await request(app).get(
      `/api/v1/invoices/${INVOICE_ID}/activity?limit=0`
    );
    expect(zeroLimit.status).toBe(400);
  });

  it("rejects unknown entry types at the schema layer", async () => {
    const res = await request(app).get(
      `/api/v1/invoices/${INVOICE_ID}/activity?types=not-a-type`
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects an invalid invoice id shape", async () => {
    const res = await request(app).get(`/api/v1/invoices/definitely-not-valid/activity`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_ENTITY_ID");
  });
});
