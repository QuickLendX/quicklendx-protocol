/**
 * Invoice-ID route validator consistency tests.
 *
 * Coverage targets:
 * ─ Property tests: every invoice-id route schema agrees with assertInvoiceId
 *   on accept/reject for generated hex ids, inv_ ULID ids, and junk strings.
 * ─ Route-level supertest cases: hex and inv_ ULID ids pass validation and
 *   reach the controller (404 for a missing record), while arbitrary strings
 *   are rejected with 400 VALIDATION_ERROR before the controller runs.
 */

import * as fc from "fast-check";
import supertest from "supertest";
import express from "express";

import { assertInvoiceId } from "../lib/entityId";
import { invoiceIdValueSchema } from "../validators/shared";
import {
  invoiceIdParamSchema as sharedInvoiceIdParamSchema,
  getBidsQuerySchema,
} from "../validators/shared";
import {
  invoiceIdParamSchema as bidsInvoiceIdParamSchema,
  createBidBodySchema,
} from "../validators/bids";
import { getSettlementsQuerySchema } from "../validators/settlements";
import {
  createParamsValidationMiddleware,
  createQueryValidationMiddleware,
} from "../middleware/validation";
import * as invoiceController from "../controllers/v1/invoices";
import * as bidController from "../controllers/v1/bids";
import * as settlementController from "../controllers/v1/settlements";
import { errorHandler } from "../middleware/error-handler";
import { invoiceStore } from "../services/invoiceStore";
import { bidStore } from "../services/bidStore";
import { settlementOrchestrator } from "../services/settlementOrchestrator";

// ── Helpers ──────────────────────────────────────────────────────────────────

/** True when assertInvoiceId accepts the value (mirrors controller behaviour). */
function assertAccepts(value: string): boolean {
  try {
    assertInvoiceId(value);
    return true;
  } catch {
    return false;
  }
}

/** Every invoice-id route validator, wrapped so each parses a bare id value. */
const ROUTE_SCHEMAS: Array<{ name: string; accepts: (v: string) => boolean }> = [
  {
    name: "invoiceIdValueSchema",
    accepts: (v) => invoiceIdValueSchema.safeParse(v).success,
  },
  {
    name: "shared invoiceIdParamSchema (GET /invoices/:id)",
    accepts: (v) => sharedInvoiceIdParamSchema.safeParse({ id: v }).success,
  },
  {
    name: "bids invoiceIdParamSchema (/bids/:invoiceId/best, /ranked)",
    accepts: (v) => bidsInvoiceIdParamSchema.safeParse({ invoiceId: v }).success,
  },
  {
    name: "getBidsQuerySchema.invoice_id",
    accepts: (v) => getBidsQuerySchema.safeParse({ invoice_id: v }).success,
  },
  {
    name: "settlements getSettlementsQuerySchema.invoice_id",
    accepts: (v) =>
      getSettlementsQuerySchema.safeParse({ invoice_id: v }).success,
  },
  {
    name: "createBidBodySchema.invoice_id",
    accepts: (v) =>
      createBidBodySchema.safeParse({
        invoice_id: v,
        bid_amount: "10",
        expected_return: "11",
        expiration_timestamp: 123,
      }).success,
  },
];

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ".split("");
const INVALID_CROCKFORD = ["I", "L", "O", "U"];

const ulidArb = fc
  .array(fc.constantFrom(...CROCKFORD_ALPHABET), { minLength: 26, maxLength: 26 })
  .map((chars) => chars.join(""));

// ── Property tests: schemas agree with assertInvoiceId ────────────────────────

describe("invoice-id route validators agree with assertInvoiceId", () => {
  it("accepts generated hex ids everywhere assertInvoiceId accepts them", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(..."0123456789abcdefABCDEF".split("")), {
          minLength: 1,
          maxLength: 64,
        }),
        (hexChars) => {
          const id = `0x${hexChars.join("")}`;
          expect(assertAccepts(id)).toBe(true);
          for (const schema of ROUTE_SCHEMAS) {
            expect(schema.accepts(id)).toBe(true);
          }
        }
      )
    );
  });

  it("rejects hex-prefixed strings containing non-hex characters", () => {
    fc.assert(
      fc.property(
        fc
          .string({ minLength: 1, maxLength: 32 })
          .filter((s) => s.split("").some((c) => !/[0-9a-fA-F]/.test(c))),
        (junk) => {
          const id = `0x${junk}`;
          expect(assertAccepts(id)).toBe(false);
          for (const schema of ROUTE_SCHEMAS) {
            expect(schema.accepts(id)).toBe(false);
          }
        }
      )
    );
  });

  it("accepts generated uppercase inv_ ULID ids", () => {
    fc.assert(
      fc.property(ulidArb, (ulid) => {
        const id = `inv_${ulid}`;
        expect(assertAccepts(id)).toBe(true);
        for (const schema of ROUTE_SCHEMAS) {
          expect(schema.accepts(id)).toBe(true);
        }
      })
    );
  });

  it("accepts generated lowercase inv_ ULID ids", () => {
    fc.assert(
      fc.property(ulidArb, (ulid) => {
        const id = `inv_${ulid.toLowerCase()}`;
        expect(assertAccepts(id)).toBe(true);
        for (const schema of ROUTE_SCHEMAS) {
          expect(schema.accepts(id)).toBe(true);
        }
      })
    );
  });

  it("rejects inv_ ids whose ULID part contains non-Crockford characters", () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.constantFrom(...[...CROCKFORD_ALPHABET, ...INVALID_CROCKFORD]), {
            minLength: 26,
            maxLength: 26,
          })
          .map((chars) => chars.join(""))
          .filter((s) => INVALID_CROCKFORD.some((c) => s.includes(c))),
        (badUlid) => {
          const id = `inv_${badUlid}`;
          expect(assertAccepts(id)).toBe(false);
          for (const schema of ROUTE_SCHEMAS) {
            expect(schema.accepts(id)).toBe(false);
          }
        }
      )
    );
  });

  it("rejects inv_ ids with wrong ULID length", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), (len) => {
        fc.pre(len !== 26);
        const ulid = "0".repeat(len);
        const id = `inv_${ulid}`;
        expect(assertAccepts(id)).toBe(false);
        for (const schema of ROUTE_SCHEMAS) {
          expect(schema.accepts(id)).toBe(false);
        }
      })
    );
  });

  it("agrees with assertInvoiceId on arbitrary junk strings", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 64 }), (junk) => {
        const expected = assertAccepts(junk);
        for (const schema of ROUTE_SCHEMAS) {
          expect(schema.accepts(junk)).toBe(expected);
        }
      })
    );
  });

  it("agrees with assertInvoiceId on whitespace-padded valid ids", () => {
    fc.assert(
      fc.property(ulidArb, fc.nat({ max: 4 }), (ulid, pad) => {
        const whitespace = " ".repeat(pad);
        const id = `${whitespace}inv_${ulid}${whitespace}`;
        // Both layers trim before validating, so padded valid ids are accepted.
        expect(schemaAgreement(id)).toBe(true);
        expect(assertAccepts(id)).toBe(true);
      })
    );
  });
});

function schemaAgreement(id: string): boolean {
  const expected = assertAccepts(id);
  return ROUTE_SCHEMAS.every((schema) => schema.accepts(id) === expected);
}

// ── Route-level supertest cases ──────────────────────────────────────────────

const VALID_ULID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const VALID_ULID_LOWER = "01arz3ndektsv4rrffq69g5fav";
const VALID_INVOICE_ULID = `inv_${VALID_ULID}`;
const VALID_INVOICE_ULID_LOWER = `inv_${VALID_ULID_LOWER}`;
const JUNK_ID = "definitely-not-an-invoice-id";

function createRouteApp() {
  const app = express();

  app.get(
    "/api/v1/invoices/:id",
    createParamsValidationMiddleware(sharedInvoiceIdParamSchema),
    invoiceController.getInvoiceById
  );
  app.get(
    "/api/v1/bids",
    createQueryValidationMiddleware(getBidsQuerySchema),
    bidController.getBids
  );
  app.get(
    "/api/v1/bids/:invoiceId/best",
    createParamsValidationMiddleware(bidsInvoiceIdParamSchema),
    bidController.getBestBid
  );
  app.get(
    "/api/v1/bids/:invoiceId/ranked",
    createParamsValidationMiddleware(bidsInvoiceIdParamSchema),
    bidController.getTopBids
  );
  app.get(
    "/api/v1/settlements",
    createQueryValidationMiddleware(getSettlementsQuerySchema),
    settlementController.getSettlements
  );

  app.use(errorHandler);
  return app;
}

describe("invoice-id route validation (supertest)", () => {
  let request: supertest.SuperTest<supertest.Test>;

  beforeAll(() => {
    // The route tests exercise validation and controller dispatch, not the
    // persistence layer. Stub the stores so a missing local dev database
    // (absent sqlite tables) cannot turn a validated request into a 500.
    jest.spyOn(invoiceStore, "findInvoiceById").mockReturnValue(undefined);
    jest.spyOn(bidStore, "getBidsPaginated").mockResolvedValue({
      data: [],
      next_cursor: null,
      has_more: false,
    });
    jest.spyOn(bidStore, "getBestBid").mockResolvedValue(null);
    jest.spyOn(bidStore, "getRankedBids").mockResolvedValue([]);
    jest
      .spyOn(settlementOrchestrator, "listPage")
      .mockReturnValue({ data: [], next_cursor: null, has_more: false });
    request = supertest(createRouteApp());
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe("GET /api/v1/invoices/:id", () => {
    it("reaches the controller for an inv_ ULID id (404, not 400)", async () => {
      const res = await request.get(`/api/v1/invoices/${VALID_INVOICE_ULID}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: "INVOICE_NOT_FOUND" });
    });

    it("reaches the controller for a lowercase inv_ ULID id (404, not 400)", async () => {
      const res = await request.get(
        `/api/v1/invoices/${VALID_INVOICE_ULID_LOWER}`
      );
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: "INVOICE_NOT_FOUND" });
    });

    it("reaches the controller for a hex id (404, not 400)", async () => {
      const res = await request.get("/api/v1/invoices/0xdeadbeef42");
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: "INVOICE_NOT_FOUND" });
    });

    it("rejects an arbitrary string with 400 VALIDATION_ERROR", async () => {
      const res = await request.get(`/api/v1/invoices/${JUNK_ID}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    });
  });

  describe("GET /api/v1/bids/:invoiceId/best", () => {
    it("reaches the controller for an inv_ ULID id (404, not 400)", async () => {
      const res = await request.get(
        `/api/v1/bids/${VALID_INVOICE_ULID}/best`
      );
      expect(res.status).toBe(404);
    });

    it("rejects an arbitrary string with 400 VALIDATION_ERROR", async () => {
      const res = await request.get(`/api/v1/bids/${JUNK_ID}/best`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    });
  });

  describe("GET /api/v1/bids/:invoiceId/ranked", () => {
    it("reaches the controller for a hex id and returns the (empty) ranking", async () => {
      const res = await request.get("/api/v1/bids/0xabc123/ranked");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [] });
    });

    it("rejects an arbitrary string with 400 VALIDATION_ERROR", async () => {
      const res = await request.get(`/api/v1/bids/${JUNK_ID}/ranked`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    });
  });

  describe("invoice_id query filters", () => {
    it("accepts inv_ ULID and hex ids on GET /api/v1/bids", async () => {
      const ulidRes = await request.get(
        `/api/v1/bids?invoice_id=${VALID_INVOICE_ULID}`
      );
      expect(ulidRes.status).toBe(200);
      expect(ulidRes.body).toEqual({ data: [], next_cursor: null, has_more: false });

      const hexRes = await request.get(
        "/api/v1/bids?invoice_id=0xdeadbeef42"
      );
      expect(hexRes.status).toBe(200);
    });

    it("rejects a junk invoice_id on GET /api/v1/bids with 400", async () => {
      const res = await request.get(`/api/v1/bids?invoice_id=${JUNK_ID}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    });

    it("accepts inv_ ULID and hex ids on GET /api/v1/settlements", async () => {
      const ulidRes = await request.get(
        `/api/v1/settlements?invoice_id=${VALID_INVOICE_ULID}`
      );
      expect(ulidRes.status).toBe(200);

      const hexRes = await request.get(
        "/api/v1/settlements?invoice_id=0xdeadbeef42"
      );
      expect(hexRes.status).toBe(200);
    });

    it("rejects a junk invoice_id on GET /api/v1/settlements with 400", async () => {
      const res = await request.get(
        `/api/v1/settlements?invoice_id=${JUNK_ID}`
      );
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR" });
    });
  });
});
