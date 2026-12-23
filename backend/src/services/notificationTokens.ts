import crypto from "crypto";
import { config } from "../config";
import { Clock, SystemClock } from "./clock";
import { getDatabase, getPreparedStatement } from "../lib/database";

const defaultClock = new SystemClock();

// ---------------------------------------------------------------------------
// SQLite-backed used-token store (replaces unbounded in-memory Set)
// ---------------------------------------------------------------------------

/**
 * Ensure the used_notification_tokens table exists before first use.
 * The authoritative creation is in v021_pending_email_changes migration;
 * this guard keeps the helpers functional in test environments that build
 * the schema in-memory without running migrations.
 */
function ensureUsedTokensTable(): void {
  getDatabase().exec(`
    CREATE TABLE IF NOT EXISTS used_notification_tokens (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_used_notification_tokens_expires_at
      ON used_notification_tokens(expires_at);
  `);
}

/**
 * Returns a stable SHA-256 hex digest of a raw token string, used as the
 * storage key so the raw token is never persisted.
 */
function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Marks a single-use verification token as used.
 * Accepts `expiresAt` so the row can be pruned once the token's validity
 * window closes - preventing unbounded growth.
 */
export function markTokenUsed(token: string, expiresAt?: number): void {
  ensureUsedTokensTable();
  const hash = tokenHash(token);
  const expiry = expiresAt ?? Date.now() + 24 * 60 * 60 * 1000;
  getPreparedStatement(
    "INSERT OR IGNORE INTO used_notification_tokens (token_hash, expires_at) VALUES (?, ?)"
  ).run(hash, expiry);
}

/**
 * Checks whether a verification token has already been consumed.
 */
export function isTokenUsed(token: string): boolean {
  ensureUsedTokensTable();
  const hash = tokenHash(token);
  const row = getPreparedStatement(
    "SELECT 1 FROM used_notification_tokens WHERE token_hash = ? LIMIT 1"
  ).get(hash);
  return row !== undefined;
}

/**
 * Prunes all used-token rows whose validity window has already closed.
 * Call periodically (e.g. from a scheduled job) to keep the table bounded.
 * Returns the number of rows deleted.
 */
export function pruneExpiredTokens(now: number = Date.now()): number {
  ensureUsedTokensTable();
  const result = getPreparedStatement(
    "DELETE FROM used_notification_tokens WHERE expires_at < ?"
  ).run(now);
  return (result as { changes: number }).changes;
}

/**
 * Reset used token store (for tests only).
 * Drops all rows from used_notification_tokens.
 */
export function resetTokenCache(): void {
  ensureUsedTokensTable();
  getDatabase().exec("DELETE FROM used_notification_tokens");
}

// ---------------------------------------------------------------------------
// Unsubscribe token helpers (unchanged)
// ---------------------------------------------------------------------------

/**
 * Computes an unguessable HMAC-SHA256 unsubscribe token for a user.
 * t = base64url(hmac_sha256(NOTIFICATION_LINK_SECRET, userId + "|unsubscribe"))
 */
export function computeUnsubscribeToken(
  userId: string,
  secret: string = config.NOTIFICATION_LINK_SECRET
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${userId}|unsubscribe`)
    .digest("base64url");
}

/**
 * Constant-time verification of an unsubscribe token.
 */
export function verifyUnsubscribeToken(
  userId: string,
  token: string | undefined | null,
  secret: string = config.NOTIFICATION_LINK_SECRET
): boolean {
  if (!token || typeof token !== "string") return false;
  const expected = computeUnsubscribeToken(userId, secret);
  if (expected.length !== token.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Purpose-bound, address-bound, expiring token helpers
// ---------------------------------------------------------------------------

/**
 * Signs a purpose-bound, optionally address-bound, expiring token.
 *
 * Format: `${userId}.${expiresAt}.${sig}` where `sig` is computed over
 * `${userId}|${purpose}|${expiresAt}[|${binding}]`.
 *
 * @param binding  Optional opaque string bound into the HMAC payload.
 *   For email-change tokens pass `emailHash(newEmail)` so a token issued for
 *   address A cannot activate address B even if the same user later requests
 *   a change to B (which would overwrite the pending record).
 */
export function sign(
  userId: string,
  purpose: string,
  expiresAt: number,
  secret: string = config.NOTIFICATION_LINK_SECRET,
  binding?: string
): string {
  const payload =
    binding !== undefined
      ? `${userId}|${purpose}|${expiresAt}|${binding}`
      : `${userId}|${purpose}|${expiresAt}`;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${userId}.${expiresAt}.${sig}`;
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
  status: number;
}

/**
 * Verifies a single-use signed token against target user, purpose, clock,
 * and single-use registry.
 *
 * - Rejects mismatching user with 403
 * - Rejects expired token with 400 TOKEN_EXPIRED
 * - Rejects already-used token with 400 TOKEN_USED
 *
 * @param binding  Must match the value passed to `sign`. Pass the same
 *   `emailHash(requestedEmail)` used at sign time so the caller can confirm
 *   the token was issued for a specific address before activating it.
 */
export function verify(
  targetUserId: string,
  purpose: string,
  token: string | undefined | null,
  clockOrNow: Clock | number = defaultClock,
  secret: string = config.NOTIFICATION_LINK_SECRET,
  binding?: string
): VerificationResult {
  if (!token || typeof token !== "string") {
    return { valid: false, error: "INVALID_TOKEN", status: 403 };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, error: "INVALID_TOKEN", status: 403 };
  }

  const [tokenUserId, expiresAtStr, sig] = parts;
  const expiresAt = parseInt(expiresAtStr, 10);
  if (isNaN(expiresAt)) {
    return { valid: false, error: "INVALID_TOKEN", status: 403 };
  }

  const payload =
    binding !== undefined
      ? `${tokenUserId}|${purpose}|${expiresAt}|${binding}`
      : `${tokenUserId}|${purpose}|${expiresAt}`;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");

  if (sig.length !== expectedSig.length) {
    return { valid: false, error: "INVALID_TOKEN", status: 403 };
  }

  const matchesSig = crypto.timingSafeEqual(
    Buffer.from(sig),
    Buffer.from(expectedSig)
  );
  if (!matchesSig) {
    return { valid: false, error: "INVALID_TOKEN", status: 403 };
  }

  // User mismatch check (token for GA rejected for GB -> 403)
  if (tokenUserId !== targetUserId) {
    return { valid: false, error: "FORBIDDEN", status: 403 };
  }

  const now = typeof clockOrNow === "number" ? clockOrNow : clockOrNow.now();

  // Expiration check (rejected after 24h -> 400 TOKEN_EXPIRED)
  if (now > expiresAt) {
    return { valid: false, error: "TOKEN_EXPIRED", status: 400 };
  }

  // Single-use check (rejected on second use -> 400 TOKEN_USED)
  if (isTokenUsed(token)) {
    return { valid: false, error: "TOKEN_USED", status: 400 };
  }

  return { valid: true, status: 200 };
}

// ---------------------------------------------------------------------------
// Email address normalisation helper (shared with notificationService)
// ---------------------------------------------------------------------------

/**
 * Returns a stable SHA-256 hex digest of a normalised email address.
 * Used as the address binding in email-change tokens so a token issued for
 * address A cannot activate address B.
 */
export function emailHash(email: string): string {
  return crypto
    .createHash("sha256")
    .update(email.toLowerCase().trim())
    .digest("hex");
}

// ---------------------------------------------------------------------------
// Mask helper (unchanged)
// ---------------------------------------------------------------------------

/**
 * Masks an email address for privacy (e.g. victim@example.com -> v***m@example.com).
 */
export function maskEmail(email: string): string {
  if (!email || !email.includes("@")) return email;
  const [localPart, domain] = email.split("@");
  if (localPart.length <= 1) {
    return `${localPart}***@${domain}`;
  }
  return `${localPart[0]}***${localPart[localPart.length - 1]}@${domain}`;
}
