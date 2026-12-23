import { Request, Response, NextFunction } from "express";
import { webhookSecretService } from "../services/webhookSecretService";
import { WebhookSecretError } from "../services/webhookSecretService";
import { NonceStore } from "./request-signing";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Header name carrying the HMAC-SHA256 signature. */
export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";

/** Header name carrying the subscriber identifier. */
export const WEBHOOK_SUBSCRIBER_HEADER = "x-webhook-subscriber-id";

/** Header name carrying the signature algorithm. */
export const WEBHOOK_ALGORITHM_HEADER = "x-webhook-signature-algorithm";

/** Header name carrying the signed Unix timestamp (seconds or milliseconds). */
export const WEBHOOK_TIMESTAMP_HEADER = "x-webhook-timestamp";

/** Header name carrying the per-request replay nonce. */
export const WEBHOOK_NONCE_HEADER = "x-webhook-nonce";

/** Allowed clock skew for the signed timestamp. */
export const WEBHOOK_TIMESTAMP_WINDOW_MS = 5 * 60 * 1000;

/** Maximum accepted nonce length, to bound replay-store memory. */
export const WEBHOOK_NONCE_MAX_LENGTH = 256;

/**
 * Environment toggle that temporarily accepts body-only (legacy) signatures.
 * Off by default, including in production, unless explicitly set to "true".
 */
export const WEBHOOK_LEGACY_SIGNATURES_ENV = "WEBHOOK_LEGACY_SIGNATURES";

/** Path prefix of the raw-body webhook ingest route. */
export const WEBHOOK_INGEST_PATH_PREFIX = "/api/v1/webhooks/ingest";

/** Replay-protection store, scoped per subscriber. */
export const webhookNonceStore = new NonceStore();

// ---------------------------------------------------------------------------
// Augment Express Request
// ---------------------------------------------------------------------------

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by webhookVerifyMiddleware when signature is valid. */
      webhookSubscriberId?: string;
      /** Which secret slot matched: "primary" | "pending". */
      webhookMatchedSecret?: "primary" | "pending";
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * True when body-only legacy signatures are enabled. The toggle must be the
 * exact string "true" (case-insensitive); anything else keeps legacy mode off.
 */
export function isLegacyWebhookSignatureEnabled(): boolean {
  return (
    (process.env[WEBHOOK_LEGACY_SIGNATURES_ENV] ?? "").trim().toLowerCase() ===
    "true"
  );
}

/**
 * True when the request targets the webhook ingest route, which owns its raw
 * body parser and must be skipped by the application-wide JSON parser.
 */
export function isWebhookIngestRequest(req: Request): boolean {
  if (req.method !== "POST") return false;
  const path = (req.path ?? req.url ?? "")
    .split("?")[0]
    .replace(/\/+$/, "")
    .toLowerCase();
  return (
    path === WEBHOOK_INGEST_PATH_PREFIX ||
    path.startsWith(`${WEBHOOK_INGEST_PATH_PREFIX}/`)
  );
}

function readStringHeader(
  value: string | string[] | undefined
): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Returns the exact bytes received for the request. `req.rawBody` is captured
 * by the JSON parser's `verify` hook; on the ingest route `express.raw()` puts
 * the Buffer on `req.body`. The string/JSON fallbacks exist only for direct
 * middleware callers that do not use a body parser.
 */
function getRawBody(req: Request): Buffer {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return Buffer.from(req.body, "utf8");
  return Buffer.from(JSON.stringify(req.body ?? ""), "utf8");
}

function parseTimestampMs(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  // Accept Unix seconds as well as milliseconds.
  return parsed < 1_000_000_000_000 ? parsed * 1000 : parsed;
}

function buildSignedPayload(
  timestamp: string,
  nonce: string,
  rawBody: Buffer
): Buffer {
  return Buffer.concat([
    Buffer.from(`${timestamp}.${nonce}.`, "utf8"),
    rawBody,
  ]);
}

function rejectInvalidSignature(res: Response): void {
  res.status(401).json({
    error: {
      message: "Webhook signature verification failed",
      code: "INVALID_WEBHOOK_SIGNATURE",
    },
  });
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

/**
 * Express middleware that verifies an incoming webhook request's signature
 * (HMAC-SHA256 or Ed25519) against the subscriber's current secret(s)/key(s).
 *
 * The signature covers `${timestamp}.${nonce}.${rawBody}`, where `rawBody` is
 * the exact bytes received. The `:subscriberId` path parameter must equal the
 * `X-Webhook-Subscriber-Id` header. A 5-minute skew window applies to the
 * timestamp, and nonces are deduplicated per subscriber with the shared
 * `NonceStore`.
 *
 * Body-only signatures are accepted only when `WEBHOOK_LEGACY_SIGNATURES=true`.
 *
 * During a rotation grace window both the primary and pending secrets are
 * accepted, enabling zero-downtime key rollover for integrators.
 *
 * Prerequisites:
 *   - `express.raw({ type: '*\/*' })` (or equivalent) must be applied
 *     **before** this middleware so that `req.body` is a raw Buffer, or the
 *     global parser must capture `req.rawBody`.
 *   - The caller must set `X-Webhook-Subscriber-Id`, `X-Webhook-Signature`,
 *     `X-Webhook-Timestamp` and `X-Webhook-Nonce` headers.
 *   - If negotiated, `X-Webhook-Signature-Algorithm` must be set to `"ed25519"`.
 *
 * On success the middleware calls `next()` and attaches:
 *   - `req.webhookSubscriberId`
 *   - `req.webhookMatchedSecret`
 *
 * On failure it responds with 401 (invalid signature / stale timestamp /
 * replay) or 400 (missing/malformed headers). Subscriber-not-found and
 * path/header mismatch are treated as 401 to avoid subscriber enumeration.
 *
 * SECURITY: Error messages deliberately omit secret values and subscriber
 * details to prevent information leakage.
 */
export function webhookVerifyMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const subscriberId = readStringHeader(req.headers[WEBHOOK_SUBSCRIBER_HEADER]);
  const signature = readStringHeader(req.headers[WEBHOOK_SIGNATURE_HEADER]);
  const algoHeader = req.headers[WEBHOOK_ALGORITHM_HEADER];

  // Validate required headers.
  if (!subscriberId) {
    res.status(400).json({
      error: {
        message: "Missing required header: X-Webhook-Subscriber-Id",
        code: "MISSING_SUBSCRIBER_HEADER",
      },
    });
    return;
  }

  if (!signature) {
    res.status(400).json({
      error: {
        message: "Missing required header: X-Webhook-Signature",
        code: "MISSING_SIGNATURE_HEADER",
      },
    });
    return;
  }

  // Bind the path subscriber to the header subscriber. A mismatch is
  // indistinguishable from a bad signature so subscribers cannot be enumerated.
  const pathSubscriber =
    typeof req.params?.subscriberId === "string"
      ? req.params.subscriberId
      : typeof req.params?.subscriberid === "string"
        ? req.params.subscriberid
        : undefined;
  if (!pathSubscriber || pathSubscriber !== subscriberId) {
    rejectInvalidSignature(res);
    return;
  }

  const rawBody = getRawBody(req);

  // Negotiate signature algorithm.
  let algo: "hmac-sha256" | "ed25519" = "hmac-sha256";
  if (algoHeader !== undefined) {
    if (
      typeof algoHeader === "string" &&
      (algoHeader === "hmac-sha256" || algoHeader === "ed25519")
    ) {
      algo = algoHeader;
    } else {
      // Unknown algorithm - run dummy check to preserve timing-safe error response
      webhookSecretService.dummyVerifyHmac(rawBody);
      rejectInvalidSignature(res);
      return;
    }
  }

  const timestampHeader = readStringHeader(
    req.headers[WEBHOOK_TIMESTAMP_HEADER]
  );
  const nonceHeader = readStringHeader(req.headers[WEBHOOK_NONCE_HEADER]);
  const legacyEnabled = isLegacyWebhookSignatureEnabled();

  let signedPayload: Buffer;
  let timestampMs: number | undefined;
  let nonce: string | undefined;
  let legacy = false;

  if (!timestampHeader && !nonceHeader) {
    if (!legacyEnabled) {
      res.status(400).json({
        error: {
          message: "Missing required header: X-Webhook-Timestamp",
          code: "MISSING_TIMESTAMP_HEADER",
        },
      });
      return;
    }
    // Explicitly opted-in deprecation window for body-only signatures.
    signedPayload = rawBody;
    legacy = true;
  } else {
    if (!timestampHeader) {
      res.status(400).json({
        error: {
          message: "Missing required header: X-Webhook-Timestamp",
          code: "MISSING_TIMESTAMP_HEADER",
        },
      });
      return;
    }
    if (!nonceHeader) {
      res.status(400).json({
        error: {
          message: "Missing required header: X-Webhook-Nonce",
          code: "MISSING_NONCE_HEADER",
        },
      });
      return;
    }

    const parsedTimestamp = parseTimestampMs(timestampHeader);
    if (parsedTimestamp === null) {
      res.status(400).json({
        error: {
          message: "Invalid X-Webhook-Timestamp header",
          code: "INVALID_WEBHOOK_TIMESTAMP",
        },
      });
      return;
    }

    if (nonceHeader.length === 0 || nonceHeader.length > WEBHOOK_NONCE_MAX_LENGTH) {
      res.status(400).json({
        error: {
          message: "Invalid X-Webhook-Nonce header",
          code: "INVALID_WEBHOOK_NONCE",
        },
      });
      return;
    }

    const now = Date.now();
    if (Math.abs(now - parsedTimestamp) > WEBHOOK_TIMESTAMP_WINDOW_MS) {
      res.status(401).json({
        error: {
          message: "Webhook timestamp outside allowed 5-minute clock-skew window",
          code: "EXPIRED_WEBHOOK_TIMESTAMP",
        },
      });
      return;
    }

    timestampMs = parsedTimestamp;
    nonce = nonceHeader;
    signedPayload = buildSignedPayload(timestampHeader, nonceHeader, rawBody);
  }

  try {
    const result = webhookSecretService.verifySignature(
      subscriberId,
      signedPayload,
      signature,
      algo
    );

    if (!result.valid) {
      rejectInvalidSignature(res);
      return;
    }

    // Record the nonce only after the signature validated, so unauthenticated
    // callers cannot burn or probe nonces.
    if (!legacy && nonce !== undefined && timestampMs !== undefined) {
      const fresh = webhookNonceStore.checkAndAdd(
        subscriberId,
        nonce,
        timestampMs,
        Date.now()
      );
      if (!fresh) {
        res.status(401).json({
          error: {
            message: "Webhook nonce already used within the window",
            code: "REPLAY_DETECTED",
          },
        });
        return;
      }
    }

    // Attach verified context to the request for downstream handlers.
    req.webhookSubscriberId = subscriberId;
    req.webhookMatchedSecret = result.matched_secret ?? undefined;

    next();
  } catch (err) {
    if (err instanceof WebhookSecretError) {
      // Treat subscriber-not-found as 401 to avoid subscriber enumeration.
      const status = err.code === "SUBSCRIBER_NOT_FOUND" ? 401 : err.status;

      if (err.code === "SUBSCRIBER_NOT_FOUND") {
        // Run dummy signature verification to match execution time
        if (algo === "ed25519") {
          webhookSecretService.dummyVerifyEd25519(signedPayload);
        } else {
          webhookSecretService.dummyVerifyHmac(signedPayload);
        }
      }

      res.status(status).json({
        error: {
          // Generic message for 401 to avoid leaking subscriber existence.
          message:
            status === 401
              ? "Webhook signature verification failed"
              : err.message,
          code: err.code,
        },
      });
      return;
    }
    next(err);
  }
}
