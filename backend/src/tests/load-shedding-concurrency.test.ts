import express, { Request, Response } from "express";
import request from "supertest";
import {
  loadSheddingMiddleware,
  CONCURRENCY_CAP,
  REQUEST_TIMEOUT_MS,
  RETRY_AFTER_SECONDS,
  getActiveRequests,
  isLoadSheddingExempt,
  resetActiveRequests,
} from "../middleware/load-shedding";

// Import the real app/middleware stack, with deterministic route fixtures in
// place of database-backed controllers. Probe behavior is covered in readiness.test.
const mockInvoiceHandler = jest.fn();
const mockStreamHandler = jest.fn();
jest.mock("../routes/v1", () => {
  const router = require("express").Router();
  router.get("/invoices", (req: Request, res: Response) => mockInvoiceHandler(req, res));
  router.get("/exports/download/:token", (req: Request, res: Response) => mockStreamHandler(req, res));
  router.get("/admin/audit/export", (req: Request, res: Response) => mockStreamHandler(req, res));
  router.post("/invoices", (req: Request, res: Response) => res.json(req.body));
  return router;
});
jest.mock("../routes/v1/admin", () => {
  const router = require("express").Router();
  router.get("/audit/export", (req: Request, res: Response) => mockStreamHandler(req, res));
  return router;
});
jest.mock("../routes/health", () => {
  const router = require("express").Router();
  router.get(["/health", "/livez", "/readyz"], (_req: Request, res: Response) => res.json({ status: "ok" }));
  return router;
});
jest.mock("../routes/webhooks", () => require("express").Router());
jest.mock("../middleware/webhook-verify", () => ({ isWebhookIngestRequest: () => false }));
jest.mock("../middleware/request-logger", () => ({ requestLogger: (_req: Request, _res: Response, next: () => void) => next() }));
jest.mock("../services/alertRouter", () => ({ alertRouter: { routeAlert: jest.fn() }, Severity: {} }));
import app from "../app";

function holdRequests() {
  const responses: Response[] = [];
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => { entered = resolve; });
  return {
    responses,
    ready,
    handler: (_req: Request, res: Response) => {
      responses.push(res);
      if (responses.length === CONCURRENCY_CAP) entered();
    },
    release: () => responses.forEach((res) => { if (!res.writableEnded) res.json({ ok: true }); }),
  };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  resetActiveRequests();
});

afterEach(() => {
  jest.useRealTimers();
  resetActiveRequests();
  jest.clearAllMocks();
});

describe("load-shedding concurrency cap", () => {
  it("serves requests under the cap and releases each slot once", async () => {
    const fixture = express();
    fixture.use(loadSheddingMiddleware);
    fixture.get("/fast", (_req, res) => res.json({ ok: true }));
    expect((await request(fixture).get("/fast")).status).toBe(200);
    expect(getActiveRequests()).toBe(0);
  });

  it("times out an unfinished response with Retry-After and releases its slot", async () => {
    const fixture = express();
    let admitted!: () => void;
    const ready = new Promise<void>((resolve) => { admitted = resolve; });
    fixture.use(loadSheddingMiddleware);
    fixture.get("/slow", () => admitted());
    const pending = request(fixture).get("/slow").then((res) => res);
    await ready;
    jest.advanceTimersByTime(REQUEST_TIMEOUT_MS);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(res.headers["retry-after"]).toBe(String(RETRY_AFTER_SECONDS));
    expect(res.body.error.code).toBe("TIMEOUT");
    expect(getActiveRequests()).toBe(0);
  });

  it("keeps a started response counted until it finishes", async () => {
    const fixture = express();
    let response!: Response;
    let admitted!: () => void;
    const ready = new Promise<void>((resolve) => { admitted = resolve; });
    fixture.use(loadSheddingMiddleware);
    fixture.get("/stream", (_req, res) => { response = res; res.write("first"); admitted(); });
    const pending = request(fixture).get("/stream").then((res) => res);
    await ready;
    jest.advanceTimersByTime(REQUEST_TIMEOUT_MS + 1);
    expect(getActiveRequests()).toBe(1);
    response.end("last");
    expect((await pending).text).toBe("firstlast");
    expect(getActiveRequests()).toBe(0);
  });
});

describe("real app load-shedding mount", () => {
  it("sheds invoices under saturation, allows probes/downloads, and recovers", async () => {
    const held = holdRequests();
    mockInvoiceHandler.mockImplementation(held.handler);
    mockStreamHandler.mockImplementation((_req: Request, res: Response) => res.end("export"));
    // Supertest is lazy: .then starts each request before waiting for admission.
    const pending = Array.from({ length: CONCURRENCY_CAP }, () => request(app).get("/api/v1/invoices").then((res) => res));
    await held.ready;
    try {
      const overflow = await request(app).get("/api/v1/invoices");
      expect(overflow.status).toBe(503);
      expect(overflow.headers["retry-after"]).toBe(String(RETRY_AFTER_SECONDS));
      expect(overflow.body.error.code).toBe("CONCURRENCY_CAP");
      for (const path of ["/health", "/livez", "/readyz", "/api/v1/exports/download/token", "/api/v1/admin/audit/export", "/admin/audit/export"]) {
        expect((await request(app).get(path)).status).toBe(200);
      }
      expect(getActiveRequests()).toBe(CONCURRENCY_CAP);
    } finally {
      held.release();
      await Promise.all(pending);
    }
    expect(getActiveRequests()).toBe(0);
    mockInvoiceHandler.mockImplementation((_req: Request, res: Response) => res.json({ ok: true }));
    expect((await request(app).get("/api/v1/invoices")).status).toBe(200);
  });

  it.each(["/api/v1/exports/download/token", "/api/v1/admin/audit/export", "/admin/audit/export"])("does not time out %s before headers, while retaining shutdown tracking", async (path) => {
    let response!: Response;
    let admitted!: () => void;
    const ready = new Promise<void>((resolve) => { admitted = resolve; });
    mockStreamHandler.mockImplementation((_req: Request, res: Response) => { response = res; admitted(); });
    const pending = request(app).get(path).then((res) => res);
    await ready;
    jest.advanceTimersByTime(REQUEST_TIMEOUT_MS * 2);
    expect(response.headersSent).toBe(false);
    expect(getActiveRequests()).toBe(1);
    response.end("export");
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.text).toBe("export");
    expect(getActiveRequests()).toBe(0);
  });

  it("parses JSON before routing protected requests", async () => {
    const res = await request(app).post("/api/v1/invoices").send({ amount: 42 });
    expect(res.status).toBe(200);
    expect(res.body.amount).toBe(42);
  });
});

describe("exemption boundaries", () => {
  it.each(["/health", "/livez/", "/READYZ", "/api/v1/exports/download/token", "/api/v1/admin/audit/export/", "/admin/audit/export"])("exempts GET/HEAD %s", (path) => {
    for (const method of ["GET", "HEAD"]) expect(isLoadSheddingExempt({ method, path } as Request)).toBe(true);
  });
  it.each(["/healthcheck", "/readyz/other", "/api/v1/exports/download", "/api/v1/exports/download/token/other", "/api/v1/admin/audit/export-other", "/api/v1/invoices"])("does not exempt neighboring route %s", (path) => {
    expect(isLoadSheddingExempt({ method: "GET", path } as Request)).toBe(false);
  });
  it("does not exempt write methods", () => {
    expect(isLoadSheddingExempt({ method: "POST", path: "/readyz" } as Request)).toBe(false);
  });
});
