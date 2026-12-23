import { Request, Response } from "express";
import supertest from "supertest";
import app from "../app";
import { createRequestLimitsMiddleware } from "../middleware/request-limits";
import { encodeCursor } from "../utils/pagination";

describe("Request limits and query validation", () => {
  it("returns 431 when an individual header exceeds its configured limit", () => {
    const middleware = createRequestLimitsMiddleware({ headerPerKeyLimit: 8 });
    const outcome: { status?: number; code?: string } = {};
    const res = {
      status(status: number) {
        outcome.status = status;
        return this;
      },
      json(body: { error?: { code?: string } }) {
        outcome.code = body.error?.code;
        return this;
      },
    };

    middleware(
      { headers: { "x-large": "123456789" } } as Request,
      res as Response,
      () => fail("expected oversized header to be rejected")
    );

    expect(outcome).toEqual({ status: 431, code: "HEADER_LIMIT_EXCEEDED" });
  });

  it("returns 400 for an oversized query parameter", async () => {
    const response = await supertest(app)
      .get(`/api/v1/invoices?search=${"x".repeat(2 * 1024 + 1)}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("QUERY_PARAM_LIMIT_EXCEEDED");
  });

  it("rejects CRLF characters in query values", async () => {
    const response = await supertest(app)
      .get("/api/v1/invoices?status=Pending%0d%0aInjected");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_QUERY_PARAM");
  });

  it("accepts a valid cursor on a paginated request", async () => {
    const cursor = encodeCursor({
      id: "invoice-cursor",
      sort_val: 1,
      scope: "",
    });
    const response = await supertest(app)
      .get(`/api/v1/invoices?limit=1&cursor=${cursor}`);

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty("data");
  });
});
