import { Request, Response, NextFunction } from "express";

/**
 * Maximum number of requests that may be in-flight simultaneously.
 * Requests arriving when this cap is reached receive 503 immediately.
 *
 * Security: keeps the cap low enough that a single burst cannot exhaust
 * server resources (file descriptors, memory, downstream connections).
 */
export const CONCURRENCY_CAP =
  process.env.NODE_ENV === "test" ? 5 : 100;

/**
 * Per-request timeout in milliseconds.
 * If a handler has not called `res.end()` within this window the middleware
 * aborts the request with 503 and a `Retry-After` header.
 *
 * Security: prevents slow-loris / slow-response amplification where an
 * attacker holds connections open indefinitely to exhaust the concurrency cap.
 */
export const REQUEST_TIMEOUT_MS =
  process.env.NODE_ENV === "test" ? 200 : 10_000;

/**
 * Seconds the client should wait before retrying after a 503.
 * Sent in the `Retry-After` header on both cap-exceeded and timeout responses.
 */
export const RETRY_AFTER_SECONDS = 5;

/** Live count of requests currently being processed. */
let activeRequests = 0;

/** Exposed for tests to inspect or reset state. */
export const getActiveRequests = () => activeRequests;
export const resetActiveRequests = () => {
  activeRequests = 0;
};

/**
 * Emit a 503 Service Unavailable response with a `Retry-After` header.
 *
 * @param res     - Express response object.
 * @param reason  - Human-readable reason code included in the JSON body.
 */
function shed(res: Response, reason: "CONCURRENCY_CAP" | "TIMEOUT"): void {
  if (res.headersSent) return;
  res
    .status(503)
    .set("Retry-After", String(RETRY_AFTER_SECONDS))
    .json({
      error: {
        message:
          reason === "CONCURRENCY_CAP"
            ? "Server is under heavy load. Please retry shortly."
            : "Request timed out. Please retry shortly.",
        code: reason,
        retryAfter: RETRY_AFTER_SECONDS,
      },
    });
}

/**
 * Load-shedding middleware.
 *
 * Enforces two independent protections:
 *
 * 1. **Concurrency cap** — if `activeRequests >= CONCURRENCY_CAP` the request
 *    is rejected immediately with 503 + `Retry-After`.  The counter is never
 *    incremented for rejected requests, so the cap is a hard ceiling.
 *
 * 2. **Request timeout** — once a request is admitted, a timer fires after
 *    `REQUEST_TIMEOUT_MS`.  If the response has not been sent by then the
 *    middleware sends 503 + `Retry-After` and decrements the counter.
 *    The `finish` / `close` events on the response always decrement the
 *    counter exactly once, preventing leaks.
 *
 * Security notes:
 * - The counter is decremented on `res.finish` *and* `res.close` (client
 *   disconnect) so aborted requests cannot hold a slot indefinitely.
 * - `res.headersSent` is checked before writing to avoid double-response
 *   errors when the handler and the timeout race.
 * - No request body is buffered here; the middleware is purely control-flow.
 */
export function isLoadSheddingExempt(req: Request): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  // Match Express's default case-insensitive, optional-trailing-slash routes.
  const path = req.path.toLowerCase().replace(/\/$/, "");
  return (
    ["/health", "/livez", "/readyz"].includes(path) ||
    /^\/api\/v1\/exports\/download\/[^/]+$/.test(path) ||
    path === "/api/v1/admin/audit/export" ||
    path === "/admin/audit/export"
  );
}

export function createLoadSheddingMiddleware(
  { exempt = () => false }: { exempt?: (req: Request) => boolean } = {},
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const isExempt = exempt(req);
    if (!isExempt && activeRequests >= CONCURRENCY_CAP) {
      shed(res, "CONCURRENCY_CAP");
      return;
    }

    // Exempt downloads still count so graceful shutdown waits for their streams.
    activeRequests++;
    let completed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const complete = () => {
      if (completed) return;
      completed = true;
      activeRequests--;
      if (timer !== undefined) clearTimeout(timer);
    };
    res.once("finish", complete);
    res.once("close", complete);

    if (!isExempt) {
      timer = setTimeout(() => {
        // Once streaming starts, keep tracking until finish/close rather than
        // writing a second response or reporting an unfinished stream drained.
        if (res.headersSent) return;
        shed(res, "TIMEOUT");
        complete();
      }, REQUEST_TIMEOUT_MS);
    }
    next();
  };
}

// Preserve the existing middleware API: no exemptions unless explicitly chosen.
export const loadSheddingMiddleware = createLoadSheddingMiddleware();
