import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

/** A request timestamp is accepted within +/- this window, so a nonce must be remembered for as long. */
export const NONCE_WINDOW_MS = 5 * 60 * 1000;
export const DEFAULT_NONCE_MAX_ENTRIES = 100_000;

// ─── Validation patterns ─────────────────────────────────────────────────────

/** v2: timestamp must be a 13-digit Unix millisecond value */
const TIMESTAMP_V2_RE = /^\d{13}$/;

/** v2: nonce must be 16–128 URL-safe characters */
const NONCE_V2_RE = /^[A-Za-z0-9_-]{16,128}$/;

// ─── Canonical string builders ───────────────────────────────────────────────

/**
 * Builds the unambiguous v2 canonical string.
 *
 * Format: `"v2\n" + METHOD + "\n" + path + "\n" + sortedQuery + "\n" + bodySha256 + "\n" + timestamp + "\n" + nonce`
 *
 * - `path` is the pathname only (no query string).
 * - `sortedQuery` is the query string reassembled from lexicographically sorted
 *   key=value pairs joined with `&`, so `?b=2&a=1` and `?a=1&b=2` produce the
 *   same canonical form.  An empty query string produces an empty segment.
 *
 * All fields are separated by newlines, so variable-length timestamp/nonce
 * values cannot shift adjacent fields into each other.
 *
 * Exported so clients and tests can use the canonical builder directly.
 */
export function buildCanonicalV2(
  method: string,
  rawUrl: string,
  bodySha256: string,
  timestamp: string,
  nonce: string,
): string {
  // Split path from query string; rawUrl may or may not contain "?"
  const qIdx = rawUrl.indexOf('?');
  const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
  const queryStr = qIdx === -1 ? '' : rawUrl.slice(qIdx + 1);

  // Sort query parameters deterministically
  let sortedQuery = '';
  if (queryStr.length > 0) {
    const params = queryStr.split('&').filter(Boolean);
    params.sort();
    sortedQuery = params.join('&');
  }

  return `v2\n${method.toUpperCase()}\n${pathname}\n${sortedQuery}\n${bodySha256}\n${timestamp}\n${nonce}`;
}

/**
 * Store contract used by `requireSignature`. A shared (e.g. Redis) store can
 * replace the in-memory implementation by implementing this one method.
 *
 * `checkAndAdd` must be atomic: it returns `false` if `(scope, nonce)` was
 * already recorded, otherwise records it and returns `true`.
 */
export interface NonceStoreLike {
  checkAndAdd(scope: string, nonce: string, timestampMs: number, nowMs?: number): boolean;
}

function resolveMaxEntries(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_NONCE_MAX_ENTRIES;
}

interface NonceEntry {
  key: string;
  expiresAt: number;
}

/**
 * In-memory replay-protection store.
 *
 * - Scoped per API key: the same nonce may be used by different keys, and one
 *   key can never burn another key's nonces.
 * - Deterministic pruning: expired entries are dropped from a queue ordered by
 *   expiry on every insert (no random sampling).
 * - Bounded: at most `maxEntries` are kept (`NONCE_MAX_ENTRIES`); when full the
 *   entry closest to expiry is evicted first. Eviction of a still-valid nonce
 *   is the memory/replay trade-off of a cap; a shared store avoids it.
 */
export class NonceStore implements NonceStoreLike {
  private readonly seen = new Set<string>();
  /** Ascending by `expiresAt`; ties keep insertion order. */
  private readonly queue: NonceEntry[] = [];

  constructor(
    private readonly windowMs: number = NONCE_WINDOW_MS,
    private readonly maxEntries: number = resolveMaxEntries(process.env.NONCE_MAX_ENTRIES),
  ) {}

  public get size(): number {
    return this.seen.size;
  }

  public checkAndAdd(scope: string, nonce: string, timestampMs: number, nowMs: number = Date.now()): boolean {
    this.prune(nowMs);

    // Length-prefix the scope so (scope, nonce) pairs can never collide.
    const key = `${scope.length}:${scope}:${nonce}`;
    if (this.seen.has(key)) return false;

    const entry: NonceEntry = { key, expiresAt: timestampMs + this.windowMs };
    this.insertOrdered(entry);
    this.seen.add(key);

    while (this.seen.size > this.maxEntries) {
      const oldest = this.queue.shift();
      if (!oldest) break;
      this.seen.delete(oldest.key);
    }
    return true;
  }

  private prune(nowMs: number): void {
    let expired = 0;
    while (expired < this.queue.length && this.queue[expired].expiresAt <= nowMs) {
      this.seen.delete(this.queue[expired].key);
      expired++;
    }
    if (expired > 0) this.queue.splice(0, expired);
  }

  private insertOrdered(entry: NonceEntry): void {
    // Timestamps are near-monotonic, so the insert point is almost always the end.
    let lo = 0;
    let hi = this.queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.queue[mid].expiresAt <= entry.expiresAt) lo = mid + 1;
      else hi = mid;
    }
    this.queue.splice(lo, 0, entry);
  }

  public _clearForTest(): void {
    this.seen.clear();
    this.queue.length = 0;
  }
}

export const nonceStore: NonceStoreLike & { size: number; _clearForTest(): void } = new NonceStore();

/**
 * Verifies a request signature.
 *
 * Version selection is controlled by `X-Signature-Version`:
 *   - `"2"` → v2 scheme (unambiguous, normalised query string, strict input formats)
 *   - absent / any other value → v1 scheme (legacy, kept while `REQUEST_SIGNING_ALLOW_V1=true`)
 *
 * The environment variable `REQUEST_SIGNING_ALLOW_V1` (default `"true"` for one
 * release) controls whether v1 is still accepted.  Set it to `"false"` to
 * enforce v2-only once all clients have migrated.
 *
 * There is **no** `NODE_ENV === "test"` bypass.  Tests must sign their requests
 * using the `signRequest` helper from `src/tests/helpers/sign-request.ts`.
 */
export function requireSignature(req: Request, res: Response, next: NextFunction): void {
  try {
    const apiKey = req.apiKey;

    // If request is not authenticated via API key (e.g. uses User JWT), skip signature requirement
    if (!apiKey) {
      return next();
    }

    if (!apiKey.signing_secret_hash) {
      res.status(403).json({
        error: { message: 'API key missing signing secret. Rotate key to generate one.', code: 'SIGNATURE_REQUIRED' }
      });
      return;
    }

    const signatureHeader = req.headers['x-signature'] as string | undefined;
    const timestampHeader = req.headers['x-timestamp'] as string | undefined;
    const nonceHeader = req.headers['x-nonce'] as string | undefined;
    const versionHeader = (req.headers['x-signature-version'] as string | undefined) ?? '1';

    if (!signatureHeader || !timestampHeader || !nonceHeader) {
      res.status(401).json({
        error: { message: 'Missing required signature headers (X-Signature, X-Timestamp, X-Nonce)', code: 'MISSING_SIGNATURE' }
      });
      return;
    }

    const isV2 = versionHeader === '2';

    // ── Input format validation (v2 only) ───────────────────────────────────
    if (isV2) {
      if (!TIMESTAMP_V2_RE.test(timestampHeader)) {
        res.status(400).json({
          error: { message: 'X-Timestamp must be a 13-digit Unix millisecond value', code: 'INVALID_TIMESTAMP' }
        });
        return;
      }
      if (!NONCE_V2_RE.test(nonceHeader)) {
        res.status(400).json({
          error: { message: 'X-Nonce must be 16–128 characters of [A-Za-z0-9_-]', code: 'INVALID_NONCE' }
        });
        return;
      }
    }

    // ── v1 gate ─────────────────────────────────────────────────────────────
    if (!isV2) {
      const allowV1 = (process.env.REQUEST_SIGNING_ALLOW_V1 ?? 'true') !== 'false';
      if (!allowV1) {
        res.status(400).json({
          error: { message: 'Signature version 1 is no longer accepted. Use X-Signature-Version: 2.', code: 'UNSUPPORTED_SIGNATURE_VERSION' }
        });
        return;
      }
      // Log deprecation warning once per request (non-blocking)
      console.warn('[RequestSigning] v1 signature received — deprecated, migrate to v2');
    }

    // ── Timestamp skew check ─────────────────────────────────────────────────
    const timestampNum = parseInt(timestampHeader, 10);
    if (isNaN(timestampNum)) {
      res.status(400).json({ error: { message: 'Invalid X-Timestamp format', code: 'INVALID_TIMESTAMP' } });
      return;
    }

    const now = Date.now();
    const skew = Math.abs(now - timestampNum);
    if (skew > NONCE_WINDOW_MS) {
      res.status(401).json({
        error: { message: 'Request timestamp outside allowed 5-minute clock-skew window', code: 'EXPIRED_SIGNATURE' }
      });
      return;
    }

    // ── Body hash ────────────────────────────────────────────────────────────
    const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    let bodySha256 = EMPTY_SHA256;
    if (req.rawBody && req.rawBody.length > 0) {
      bodySha256 = crypto.createHash('sha256').update(req.rawBody).digest('hex');
    }

    // ── Canonical payload ────────────────────────────────────────────────────
    let payload: string;
    if (isV2) {
      payload = buildCanonicalV2(req.method, req.originalUrl, bodySha256, timestampHeader, nonceHeader);
    } else {
      // v1: no separators between fields (preserved exactly for backward compatibility)
      payload = `${req.method.toUpperCase()}${req.originalUrl}${bodySha256}${timestampHeader}${nonceHeader}`;
    }

    // ── HMAC verification (current secret, then previous secret) ─────────────
    const sigBuf = Buffer.from(signatureHeader);

    function tryVerify(secret: string): boolean {
      const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
      const expectedBuf = Buffer.from(expected);
      return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    }

    let isValid = tryVerify(apiKey.signing_secret_hash);

    if (!isValid && apiKey.prev_signing_secret_hash && apiKey.prev_secret_expires_at) {
      const prevExpiresAt = new Date(apiKey.prev_secret_expires_at).getTime();
      if (now < prevExpiresAt) {
        isValid = tryVerify(apiKey.prev_signing_secret_hash);
      }
    }

    if (!isValid) {
      res.status(401).json({
        error: { message: 'Invalid signature', code: 'INVALID_SIGNATURE' }
      });
      return;
    }

    // ── Replay protection ────────────────────────────────────────────────────
    // Record the nonce only after the signature validated, scoped to this API
    // key, so unauthenticated callers can neither burn nor probe nonces.
    if (!nonceStore.checkAndAdd(apiKey.id, nonceHeader, timestampNum, now)) {
      res.status(401).json({
        error: { message: 'Nonce already used within the window', code: 'REPLAY_DETECTED' }
      });
      return;
    }

    next();
  } catch (err) {
    console.error('[RequestSigning] Error validating signature:', err);
    res.status(500).json({
      error: { message: 'Internal server error validating signature', code: 'INTERNAL_ERROR' }
    });
  }
}
