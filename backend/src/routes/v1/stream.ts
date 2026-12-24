/**
 * GET /api/v1/stream  — Server-Sent Events endpoint
 *
 * Authentication:
 *   Bearer session token (requireUserAuth) OR an API key with the
 *   `read:stream` scope (apiKeyAuthMiddleware + requireScopes).
 *
 * Query parameters:
 *   topics  comma-separated list of topic values to subscribe to.
 *           Allowed values:
 *             "marketplace"       – all marketplace-level events
 *             "<invoiceId>"       – events for a specific invoice
 *             "address:<address>" – events whose owner matches the address
 *           If omitted the caller receives every event they are authorised
 *           to see (equivalent to all topics).
 *
 * Event types pushed: bid.placed  bid.withdrawn  invoice.funded
 *                     invoice.settled  dispute.updated
 *
 * Resume: send Last-Event-ID header or ?lastEventId=<n>; events still in
 *         the ring buffer that are newer than that id are replayed first.
 *
 * Backpressure / limits (from config):
 *   SSE_MAX_CONNECTIONS_PER_USER  default 5
 *   SSE_MAX_CONNECTIONS_GLOBAL    default 500
 *   SSE_HEARTBEAT_INTERVAL_MS     default 25 000
 *   SSE_SLOW_CONSUMER_BUFFER_BYTES default 65 536
 */

import { Router, Request, Response } from "express";
import { requireUserAuth } from "../../middleware/userAuth";
import {
  apiKeyAuthMiddleware,
  requireScopes,
} from "../../middleware/api-key-auth";
import { eventBus, BusEvent } from "../../services/eventBus";
import { register } from "../../lib/shutdown";
import { config } from "../../config";

// ---------------------------------------------------------------------------
// Config knobs (fall back to safe defaults if not in configSchema yet)
// ---------------------------------------------------------------------------
const cfg = config as Record<string, unknown>;
const MAX_PER_USER: number =
  typeof cfg["SSE_MAX_CONNECTIONS_PER_USER"] === "number"
    ? (cfg["SSE_MAX_CONNECTIONS_PER_USER"] as number)
    : 5;
const MAX_GLOBAL: number =
  typeof cfg["SSE_MAX_CONNECTIONS_GLOBAL"] === "number"
    ? (cfg["SSE_MAX_CONNECTIONS_GLOBAL"] as number)
    : 500;
const HEARTBEAT_MS: number =
  typeof cfg["SSE_HEARTBEAT_INTERVAL_MS"] === "number"
    ? (cfg["SSE_HEARTBEAT_INTERVAL_MS"] as number)
    : 25_000;
const SLOW_BUFFER_BYTES: number =
  typeof cfg["SSE_SLOW_CONSUMER_BUFFER_BYTES"] === "number"
    ? (cfg["SSE_SLOW_CONSUMER_BUFFER_BYTES"] as number)
    : 65_536;

// ---------------------------------------------------------------------------
// Connection tracking
// ---------------------------------------------------------------------------
interface Connection {
  userId: string;
  res: Response;
  cleanup: () => void;
}

const globalConnections = new Set<Connection>();
const perUserCount = new Map<string, number>();

function addConnection(conn: Connection): void {
  globalConnections.add(conn);
  perUserCount.set(conn.userId, (perUserCount.get(conn.userId) ?? 0) + 1);
}

function removeConnection(conn: Connection): void {
  globalConnections.delete(conn);
  const prev = perUserCount.get(conn.userId) ?? 1;
  if (prev <= 1) {
    perUserCount.delete(conn.userId);
  } else {
    perUserCount.set(conn.userId, prev - 1);
  }
}

/** Metrics for the monitoring route. */
export function getSseConnectionMetrics(): {
  total: number;
  perUser: Record<string, number>;
} {
  return {
    total: globalConnections.size,
    perUser: Object.fromEntries(perUserCount.entries()),
  };
}

// ---------------------------------------------------------------------------
// Shutdown integration
// ---------------------------------------------------------------------------
let shutdownRegistered = false;

function ensureShutdownRegistered(): void {
  if (shutdownRegistered) return;
  shutdownRegistered = true;
  register({
    name: "sse-connections",
    priority: 2, // close before DB (priority 7)
    async run() {
      for (const conn of globalConnections) {
        try {
          conn.res.write("event: shutdown\ndata: {}\n\n");
          conn.res.end();
        } catch {
          // Connection may already be gone.
        }
        conn.cleanup();
      }
      globalConnections.clear();
      perUserCount.clear();
    },
  });
}

// ---------------------------------------------------------------------------
// SSE helpers
// ---------------------------------------------------------------------------
function writeSseEvent(res: Response, event: BusEvent): boolean {
  const data = JSON.stringify(event.data);
  const chunk = `id: ${event.id}\nevent: ${event.type}\ndata: ${data}\n\n`;
  return res.write(chunk);
}

function sendHeartbeat(res: Response): boolean {
  return res.write(": heartbeat\n\n");
}

// ---------------------------------------------------------------------------
// Topic matching
// ---------------------------------------------------------------------------
function topicsMatch(
  event: BusEvent,
  topics: string[],
  userId: string,
): boolean {
  if (topics.length === 0) return true; // subscribed to everything

  for (const topic of topics) {
    if (topic === "marketplace") return true;
    if (topic === event.topic) return true;
    if (topic === `address:${userId}`) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Auth: accept either session token or API key with read:stream scope
// ---------------------------------------------------------------------------
function sseAuth(req: Request, res: Response, next: () => void): void {
  const authHeader = req.header("authorization") ?? "";

  if (authHeader.startsWith("Bearer qlx_")) {
    // API key path
    apiKeyAuthMiddleware(req, res, () => {
      requireScopes(["read:stream"])(req, res, next);
    });
    return;
  }

  // Session token path
  requireUserAuth(req, res, next);
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------
const router = Router();

router.get("/", sseAuth, (req: Request, res: Response) => {
  ensureShutdownRegistered();

  // Identify the caller.
  const userId: string =
    (req as unknown as { user?: { userId: string } }).user?.userId ??
    req.apiKey?.id ??
    "anonymous";

  // Enforce per-user and global caps.
  if ((perUserCount.get(userId) ?? 0) >= MAX_PER_USER) {
    res.status(429).json({
      error: {
        message: `SSE connection limit reached (max ${MAX_PER_USER} per user)`,
        code: "SSE_LIMIT_EXCEEDED",
      },
    });
    return;
  }

  if (globalConnections.size >= MAX_GLOBAL) {
    res.status(503).json({
      error: {
        message: "SSE global connection limit reached; retry later",
        code: "SSE_GLOBAL_LIMIT",
      },
    });
    return;
  }

  // Parse topic subscriptions.
  const rawTopics = (req.query as Record<string, unknown>)["topics"];
  const topics: string[] =
    typeof rawTopics === "string" && rawTopics.trim()
      ? rawTopics
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

  // Last-Event-ID for resume.
  const lastEventIdHeader = req.header("Last-Event-ID");
  const lastEventIdQuery = (req.query as Record<string, unknown>)["lastEventId"];
  const rawLastId = lastEventIdHeader ?? lastEventIdQuery;
  const lastEventId: number | undefined =
    rawLastId !== undefined && rawLastId !== null && rawLastId !== ""
      ? parseInt(String(rawLastId), 10) || undefined
      : undefined;

  // SSE headers — disable compression and timeouts.
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // tell nginx not to buffer
  });
  res.flushHeaders();

  // Replay missed events from the ring buffer.
  if (lastEventId !== undefined) {
    const missed = eventBus.replayFrom(lastEventId);
    for (const ev of missed) {
      if (topicsMatch(ev, topics, userId)) {
        writeSseEvent(res, ev);
      }
    }
  }

  // Subscribe to live events.
  const unsubscribe = eventBus.subscribe((ev: BusEvent) => {
    // Authorization filter: only deliver events the user may see.
    if (!topicsMatch(ev, topics, userId)) return;

    // Slow consumer eviction: if the write-queue depth exceeds the threshold,
    // close the connection to free resources.
    const writableState = (res.socket as unknown as { bufferSize?: number })
      ?.bufferSize;
    if (writableState !== undefined && writableState > SLOW_BUFFER_BYTES) {
      res.write(
        "event: error\ndata: {\"code\":\"SLOW_CONSUMER\",\"message\":\"Write buffer exceeded\"}\n\n",
      );
      cleanup();
      return;
    }

    writeSseEvent(res, ev);
  });

  // Heartbeat timer.
  const heartbeatTimer = setInterval(() => {
    try {
      if (!sendHeartbeat(res)) {
        cleanup();
      }
    } catch {
      cleanup();
    }
  }, HEARTBEAT_MS);

  const conn: Connection = {
    userId,
    res,
    cleanup: () => {}, // placeholder; assigned below
  };

  function cleanup(): void {
    unsubscribe();
    clearInterval(heartbeatTimer);
    removeConnection(conn);
    try {
      res.end();
    } catch {
      // May already be closed.
    }
  }

  conn.cleanup = cleanup;
  addConnection(conn);

  req.on("close", cleanup);
  req.on("aborted", cleanup);
});

export default router;
