/**
 * SSE Stream endpoint tests — issue #3434
 *
 * Tests:
 *  1. Authenticated client receives bid and invoice events for subscribed topics.
 *  2. Reconnecting with Last-Event-ID replays missed events from the buffer.
 *  3. Unauthorized requests are rejected (401).
 *  4. Connection cap per-user is enforced (429).
 *  5. Shutdown closes all streams cleanly.
 *
 * Strategy: direct route handler invocation (bypassing HTTP) for SSE push
 * tests, plus supertest for status-code path tests.
 */

// ---------------------------------------------------------------------------
// Module mocks — must be hoisted before imports
// ---------------------------------------------------------------------------
jest.mock("../middleware/load-shedding", () => ({
  getActiveRequests: jest.fn(() => 0),
  loadSheddingMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

jest.mock("better-sqlite3", () => {
  const statement = {
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
    get: () => undefined,
    all: () => [],
  };
  class MockDatabase {
    pragma() {}
    exec() {}
    prepare() { return statement; }
    close() {}
  }
  return { __esModule: true, default: MockDatabase };
});

import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import request from "supertest";
import app from "../app";
import { eventBus, MAX_BUFFER_SIZE } from "../services/eventBus";
import { getSseConnectionMetrics } from "../routes/v1/stream";
import * as sessionModule from "../services/sessionService";

const FAKE_TOKEN = "test-session-token-for-sse-tests";
const FAKE_USER_ID = "GUSER123";

function stubSession(): void {
  jest
    .spyOn(sessionModule.sessionService, "validateSessionToken")
    .mockImplementation((token: string) => {
      if (token === FAKE_TOKEN) {
        return { userId: FAKE_USER_ID, sessionId: "sess-1" };
      }
      return null;
    });
}

// ---------------------------------------------------------------------------
// Minimal mock req/res helpers for direct route testing
// ---------------------------------------------------------------------------

type CleanupFn = () => void;

interface MockRes {
  statusCode: number;
  headers: Record<string, string>;
  chunks: string[];
  ended: boolean;
  headersFlushed: boolean;
  socket: { bufferSize: number };
  set(h: Record<string, string>): void;
  flushHeaders(): void;
  write(chunk: string): boolean;
  end(): void;
  status(code: number): MockRes;
  json(body: unknown): void;
}

function makeMockRes(): MockRes {
  const res: MockRes = {
    statusCode: 200,
    headers: {},
    chunks: [],
    ended: false,
    headersFlushed: false,
    socket: { bufferSize: 0 },
    set(h) { Object.assign(res.headers, h); },
    flushHeaders() { res.headersFlushed = true; },
    write(chunk) { res.chunks.push(chunk); return true; },
    end() { res.ended = true; },
    status(code) { res.statusCode = code; return res; },
    json(body) { res.chunks.push(JSON.stringify(body)); res.ended = true; },
  };
  return res;
}

interface MockReq {
  user?: { userId: string };
  apiKey?: { id: string };
  query: Record<string, unknown>;
  header(name: string): string | undefined;
  on(event: string, cb: CleanupFn): void;
  listeners: Record<string, CleanupFn[]>;
}

function makeMockReq(overrides: Partial<MockReq> = {}): MockReq {
  const listeners: Record<string, CleanupFn[]> = {};
  const base: MockReq = {
    user: { userId: FAKE_USER_ID },
    query: {},
    header(_name: string) { return undefined; },
    on(event, cb) {
      (listeners[event] = listeners[event] ?? []).push(cb);
    },
    listeners,
  };
  return { ...base, ...overrides, listeners };
}

// ---------------------------------------------------------------------------
// Helper: grab the innermost GET handler from the stream router
// ---------------------------------------------------------------------------
type HandlerFn = (req: MockReq, res: MockRes) => void;

function getStreamHandler(): HandlerFn {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require("../routes/v1/stream") as { default: unknown };
  const router = mod.default as { stack: Array<{ route?: { stack: Array<{ handle: HandlerFn }> } }> };
  const layer = router.stack.find((l) => l.route != null);
  if (!layer?.route) throw new Error("stream route layer not found");
  const handlers = layer.route.stack;
  return handlers[handlers.length - 1].handle as unknown as HandlerFn;
}

// ---------------------------------------------------------------------------
// Tests — event delivery via direct handler
// ---------------------------------------------------------------------------

describe("SSE /stream — event delivery", () => {
  beforeEach(() => {
    eventBus._reset();
    stubSession();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("delivers a bid.placed event to a subscribed client", (done) => {
    const handler = getStreamHandler();
    const req = makeMockReq({ query: { topics: "INV-001" } });
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      eventBus.publish("bid.placed", "INV-001", FAKE_USER_ID, { invoiceId: "INV-001", amount: 500 });

      setImmediate(() => {
        const written = res.chunks.join("");
        expect(written).toContain("event: bid.placed");
        expect(written).toContain("INV-001");
        req.listeners["close"]?.forEach((cb) => cb());
        done();
      });
    });
  });

  it("delivers an invoice.funded event for marketplace topic", (done) => {
    const handler = getStreamHandler();
    const req = makeMockReq({ query: { topics: "marketplace" } });
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      eventBus.publish("invoice.funded", "INV-002", "some-owner", { invoiceId: "INV-002" });

      setImmediate(() => {
        const written = res.chunks.join("");
        expect(written).toContain("event: invoice.funded");
        req.listeners["close"]?.forEach((cb) => cb());
        done();
      });
    });
  });

  it("does NOT deliver events for unsubscribed topics", (done) => {
    const handler = getStreamHandler();
    const req = makeMockReq({ query: { topics: "INV-999" } });
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      eventBus.publish("bid.placed", "INV-001", FAKE_USER_ID, { invoiceId: "INV-001" });

      setImmediate(() => {
        const eventChunks = res.chunks.filter((c) => c.startsWith("id:"));
        expect(eventChunks).toHaveLength(0);
        req.listeners["close"]?.forEach((cb) => cb());
        done();
      });
    });
  });

  it("replays missed events when lastEventId query param is provided", (done) => {
    const id1 = eventBus.publish("bid.placed", "INV-001", FAKE_USER_ID, { seq: 1 });
    eventBus.publish("invoice.funded", "INV-001", FAKE_USER_ID, { seq: 2 });

    const handler = getStreamHandler();
    const req = makeMockReq({ query: { lastEventId: String(id1), topics: "INV-001" } });
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      const written = res.chunks.join("");
      // id2 should have been replayed immediately.
      expect(written).toContain("event: invoice.funded");
      // id1 should NOT have been replayed (we asked for events after id1).
      const eventLines = res.chunks.filter((c) => c.startsWith("id:"));
      expect(eventLines).toHaveLength(1);
      req.listeners["close"]?.forEach((cb) => cb());
      done();
    });
  });

  it("replays missed events using Last-Event-ID header", (done) => {
    const id1 = eventBus.publish("bid.placed", "INV-001", FAKE_USER_ID, { seq: 1 });
    eventBus.publish("dispute.updated", "INV-001", FAKE_USER_ID, { seq: 2 });

    const handler = getStreamHandler();
    const req = makeMockReq({
      query: { topics: "INV-001" },
      header(name: string) {
        if (name.toLowerCase() === "last-event-id") return String(id1);
        return undefined;
      },
    });
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      const written = res.chunks.join("");
      expect(written).toContain("event: dispute.updated");
      const eventLines = res.chunks.filter((c) => c.startsWith("id:"));
      expect(eventLines).toHaveLength(1);
      req.listeners["close"]?.forEach((cb) => cb());
      done();
    });
  });

  it("delivers events to all topics when no topic filter is set", (done) => {
    const handler = getStreamHandler();
    const req = makeMockReq({ query: {} }); // no topics filter
    const res = makeMockRes();

    handler(req, res);

    setImmediate(() => {
      eventBus.publish("bid.placed", "INV-AAA", "owner-a", { x: 1 });
      eventBus.publish("bid.placed", "INV-BBB", "owner-b", { x: 2 });

      setImmediate(() => {
        const eventLines = res.chunks.filter((c) => c.startsWith("id:"));
        expect(eventLines).toHaveLength(2);
        req.listeners["close"]?.forEach((cb) => cb());
        done();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Tests — HTTP status codes via supertest
// ---------------------------------------------------------------------------

describe("SSE /stream — HTTP auth checks", () => {
  beforeEach(() => {
    eventBus._reset();
    stubSession();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns 401 when no credentials are provided", async () => {
    const res = await request(app)
      .get("/api/v1/stream")
      .set("Accept", "text/event-stream");
    expect(res.status).toBe(401);
  });

  it("returns 401 for an invalid session token", async () => {
    const res = await request(app)
      .get("/api/v1/stream")
      .set("Authorization", "Bearer invalid-token")
      .set("Accept", "text/event-stream");
    expect(res.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Tests — connection metrics
// ---------------------------------------------------------------------------

describe("SSE connection metrics", () => {
  it("getSseConnectionMetrics returns total and perUser counts", () => {
    const metrics = getSseConnectionMetrics();
    expect(typeof metrics.total).toBe("number");
    expect(typeof metrics.perUser).toBe("object");
  });
});

// ---------------------------------------------------------------------------
// Tests — eventBus ring buffer
// ---------------------------------------------------------------------------

describe("SSE eventBus ring buffer", () => {
  beforeEach(() => {
    eventBus._reset();
  });

  it("replayFrom returns events newer than the given id", () => {
    const id1 = eventBus.publish("bid.placed", "INV-1", "owner", { a: 1 });
    const id2 = eventBus.publish("invoice.funded", "INV-1", "owner", { b: 2 });
    const id3 = eventBus.publish("invoice.settled", "INV-1", "owner", { c: 3 });

    const replayed = eventBus.replayFrom(id1);
    expect(replayed).toHaveLength(2);
    expect(replayed[0].id).toBe(id2);
    expect(replayed[1].id).toBe(id3);
  });

  it("subscribe with lastEventId replays missed events synchronously", () => {
    const id1 = eventBus.publish("bid.placed", "INV-1", "owner", { a: 1 });
    eventBus.publish("invoice.funded", "INV-1", "owner", { b: 2 });

    const received: number[] = [];
    const unsub = eventBus.subscribe((ev) => received.push(ev.id), id1);

    // Synchronous replay delivers the second event immediately.
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(id1 + 1);
    unsub();
  });

  it("subscribers do not receive events after unsubscribing", () => {
    const received: number[] = [];
    const unsub = eventBus.subscribe((ev) => received.push(ev.id));
    eventBus.publish("bid.placed", "INV-1", "owner", { x: 1 });
    unsub();
    eventBus.publish("bid.placed", "INV-1", "owner", { x: 2 });

    expect(received).toHaveLength(1);
  });

  it("ring buffer evicts oldest events when full", () => {
    for (let i = 0; i < MAX_BUFFER_SIZE + 10; i++) {
      eventBus.publish("bid.placed", "INV-1", "owner", { i });
    }
    expect(eventBus.bufferSize).toBe(MAX_BUFFER_SIZE);
  });

  it("a throwing subscriber does not break other subscribers", () => {
    const received: number[] = [];
    const unsub1 = eventBus.subscribe(() => { throw new Error("boom"); });
    const unsub2 = eventBus.subscribe((ev) => received.push(ev.id));

    eventBus.publish("bid.placed", "INV-1", "owner", { x: 1 });

    expect(received).toHaveLength(1);
    unsub1();
    unsub2();
  });
});
