/**
 * SEP-10-style wallet sign-in and signed session management.
 *
 * Uses Node's built-in crypto for Ed25519 verification and Stellar G-address
 * decoding (RFC 4648 base32 + CRC16-XModem) instead of adding @stellar/stellar-sdk.
 */
import crypto from "crypto";
import { config } from "../config";
import { getDatabase } from "../lib/database";
import { Clock, SystemClock } from "./clock";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const SESSION_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CLOCK_SKEW_MS = 30 * 1000;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export type AuthErrorCode =
  | "INVALID_ADDRESS"
  | "INVALID_CHALLENGE"
  | "CHALLENGE_EXPIRED"
  | "CHALLENGE_USED"
  | "INVALID_SIGNATURE"
  | "INVALID_SESSION"
  | "INVALID_REFRESH_TOKEN"
  | "REFRESH_TOKEN_EXPIRED"
  | "SESSION_REVOKED";

export class AuthError extends Error {
  constructor(
    public readonly code: AuthErrorCode,
    message: string,
    public readonly status: number = 401
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function base32Decode(input: string): Buffer {
  if (!/^[A-Z2-7]+$/.test(input)) {
    throw new Error("Invalid base32 characters");
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of input) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    throw new Error("Non-zero base32 padding");
  }
  return Buffer.from(out);
}

export function crc16Xmodem(data: Buffer): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

/**
 * Decode a Stellar G-address into its 32-byte Ed25519 public key.
 * Layout: version (0x30) || public key (32 bytes) || CRC16-XModem (little endian).
 */
export function decodeStellarAddress(address: string): Buffer {
  if (typeof address !== "string" || !/^G[A-Z2-7]{55}$/.test(address)) {
    throw new AuthError("INVALID_ADDRESS", "Invalid Stellar address", 400);
  }
  let decoded: Buffer;
  try {
    decoded = base32Decode(address);
  } catch {
    throw new AuthError("INVALID_ADDRESS", "Invalid Stellar address", 400);
  }
  if (decoded.length !== 35 || decoded[0] !== 0x30) {
    throw new AuthError("INVALID_ADDRESS", "Invalid Stellar address", 400);
  }
  const expected = crc16Xmodem(decoded.subarray(0, 33));
  const actual = decoded[33] | (decoded[34] << 8);
  if (expected !== actual) {
    throw new AuthError("INVALID_ADDRESS", "Invalid Stellar address checksum", 400);
  }
  return Buffer.from(decoded.subarray(1, 33));
}

function normalizeSignature(signature: string): Buffer {
  if (typeof signature !== "string") {
    throw new AuthError("INVALID_SIGNATURE", "Invalid signature");
  }
  const trimmed = signature.trim();
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const buf = Buffer.from(normalized, "base64");
  if (buf.length !== 64) {
    throw new AuthError("INVALID_SIGNATURE", "Invalid signature");
  }
  return buf;
}

export function verifyEd25519Signature(
  address: string,
  message: string | Buffer,
  signature: string
): boolean {
  try {
    const publicKeyRaw = decodeStellarAddress(address);
    const publicKey = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, publicKeyRaw]),
      format: "der",
      type: "spki",
    });
    const data = typeof message === "string" ? Buffer.from(message, "utf8") : message;
    return crypto.verify(null, data, publicKey, normalizeSignature(signature));
  } catch {
    return false;
  }
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export interface ChallengeResult {
  challenge: string;
  nonce: string;
  address: string;
  domain: string;
  expires_at: string;
  expires_in: number;
}

export interface SessionResult {
  token: string;
  session_token: string;
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  address: string;
  expires_at: string;
  expires_in: number;
  refresh_expires_at: string;
  session_id: string;
}

export interface SessionValidation {
  userId: string;
  sessionId: string;
  expiresAt: number;
}

export interface VerifyChallengeInput {
  address?: string;
  challenge?: string;
  nonce?: string;
  signature: string;
}

interface ChallengeRow {
  nonce: string;
  address: string;
  domain: string;
  message: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

interface SessionRow {
  id: string;
  address: string;
  refresh_token_hash: string;
  expires_at: number;
  refresh_expires_at: number;
  revoked_at: number | null;
}

const AUTH_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS auth_challenges (
    nonce TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    domain TEXT NOT NULL,
    message TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires_at ON auth_challenges(expires_at);
  CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    refresh_token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    refresh_expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_address ON auth_sessions(address);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at);
`;

function buildChallengeMessage(
  domain: string,
  address: string,
  nonce: string,
  issuedAt: number,
  expiresAt: number
): string {
  return (
    `${domain} wants you to sign in with your Stellar account:\n` +
    `${address}\n\n` +
    `Nonce: ${nonce}\n` +
    `Issued At: ${new Date(issuedAt).toISOString()}\n` +
    `Expiration Time: ${new Date(expiresAt).toISOString()}`
  );
}

export interface SessionServiceOptions {
  clock?: Clock;
  signingSecret?: string;
  domain?: string;
  challengeTtlMs?: number;
  sessionTtlMs?: number;
  refreshTtlMs?: number;
  clockSkewMs?: number;
}

export class SessionService {
  private readonly clock: Clock;
  private readonly signingSecret: string;
  private readonly domain: string;
  private readonly challengeTtlMs: number;
  private readonly sessionTtlMs: number;
  private readonly refreshTtlMs: number;
  private readonly clockSkewMs: number;

  constructor(options: SessionServiceOptions = {}) {
    this.clock = options.clock ?? new SystemClock();
    this.signingSecret = options.signingSecret ?? config.SESSION_SIGNING_SECRET;
    this.domain = options.domain ?? config.AUTH_DOMAIN;
    this.challengeTtlMs = options.challengeTtlMs ?? CHALLENGE_TTL_MS;
    this.sessionTtlMs = options.sessionTtlMs ?? SESSION_TTL_MS;
    this.refreshTtlMs = options.refreshTtlMs ?? REFRESH_TTL_MS;
    this.clockSkewMs = options.clockSkewMs ?? CLOCK_SKEW_MS;
  }

  private ensureSchema(): void {
    getDatabase().exec(AUTH_SCHEMA_SQL);
  }

  createChallenge(address: string, clock: Clock = this.clock): ChallengeResult {
    decodeStellarAddress(address);
    this.ensureSchema();
    const now = clock.now();
    const nonce = crypto.randomBytes(32).toString("base64url");
    const expiresAt = now + this.challengeTtlMs;
    const message = buildChallengeMessage(this.domain, address, nonce, now, expiresAt);
    const db = getDatabase();
    db.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").run(now - this.challengeTtlMs);
    db.prepare(
      `INSERT INTO auth_challenges (nonce, address, domain, message, expires_at, used_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`
    ).run(nonce, address, this.domain, message, expiresAt, now);
    return {
      challenge: message,
      nonce,
      address,
      domain: this.domain,
      expires_at: new Date(expiresAt).toISOString(),
      expires_in: Math.floor(this.challengeTtlMs / 1000),
    };
  }

  verifyChallenge(input: VerifyChallengeInput, clock: Clock = this.clock): SessionResult {
    this.ensureSchema();
    const db = getDatabase();
    let nonce = input.nonce?.trim();
    if (!nonce && input.challenge) {
      const match = input.challenge.match(/Nonce:\s*([A-Za-z0-9_-]+)/);
      nonce = match ? match[1] : input.challenge.trim();
    }
    if (!nonce) {
      throw new AuthError("INVALID_CHALLENGE", "Challenge nonce is required", 400);
    }
    const row = db
      .prepare("SELECT * FROM auth_challenges WHERE nonce = ?")
      .get(nonce) as ChallengeRow | undefined;
    if (!row) throw new AuthError("INVALID_CHALLENGE", "Challenge not found", 401);
    if (row.used_at !== null) {
      throw new AuthError("CHALLENGE_USED", "Challenge has already been used", 401);
    }
    if (row.domain !== this.domain) {
      throw new AuthError("INVALID_CHALLENGE", "Challenge domain mismatch", 401);
    }
    if (input.address && input.address !== row.address) {
      throw new AuthError("INVALID_CHALLENGE", "Challenge address mismatch", 401);
    }
    if (input.challenge && input.challenge !== row.message && input.challenge !== row.nonce) {
      throw new AuthError("INVALID_CHALLENGE", "Challenge message mismatch", 401);
    }
    const now = clock.now();
    if (now > row.expires_at + this.clockSkewMs || now < row.created_at - this.clockSkewMs) {
      throw new AuthError("CHALLENGE_EXPIRED", "Challenge has expired", 401);
    }
    if (!verifyEd25519Signature(row.address, row.message, input.signature)) {
      throw new AuthError("INVALID_SIGNATURE", "Invalid challenge signature", 401);
    }

    const consumed = db
      .prepare("UPDATE auth_challenges SET used_at = ? WHERE nonce = ? AND used_at IS NULL")
      .run(now, nonce);
    if (consumed.changes !== 1) {
      throw new AuthError("CHALLENGE_USED", "Challenge has already been used", 401);
    }

    return this.issueSession(row.address, clock, now);
  }

  /**
   * Issue a session for an already-authenticated address. External callers
   * must obtain the address through verifyChallenge; tests use this directly.
   */
  createSession(address: string, clock: Clock = this.clock): SessionResult {
    decodeStellarAddress(address);
    this.ensureSchema();
    return this.issueSession(address, clock, clock.now());
  }

  private issueSession(address: string, clock: Clock, now: number): SessionResult {
    const db = getDatabase();
    const sessionId = crypto.randomBytes(16).toString("hex");
    const refreshToken = crypto.randomBytes(32).toString("base64url");
    const expiresAt = now + this.sessionTtlMs;
    const refreshExpiresAt = now + this.refreshTtlMs;
    db.prepare(
      `INSERT INTO auth_sessions
        (id, address, refresh_token_hash, expires_at, refresh_expires_at, revoked_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(sessionId, address, sha256(refreshToken), expiresAt, refreshExpiresAt, now, now);
    return this.buildSessionResult(address, sessionId, refreshToken, now, expiresAt, refreshExpiresAt);
  }

  private buildSessionResult(
    address: string,
    sessionId: string,
    refreshToken: string,
    now: number,
    expiresAt: number,
    refreshExpiresAt: number
  ): SessionResult {
    const token = this.signSessionToken(address, sessionId, now, expiresAt);
    return {
      token,
      session_token: token,
      access_token: token,
      refresh_token: refreshToken,
      token_type: "Bearer",
      address,
      expires_at: new Date(expiresAt).toISOString(),
      expires_in: Math.max(0, Math.floor((expiresAt - now) / 1000)),
      refresh_expires_at: new Date(refreshExpiresAt).toISOString(),
      session_id: sessionId,
    };
  }

  private signSessionToken(address: string, sessionId: string, issuedAt: number, expiresAt: number): string {
    const payload = Buffer.from(
      JSON.stringify({ v: 1, typ: "session", sub: address, sid: sessionId, iat: issuedAt, exp: expiresAt }),
      "utf8"
    ).toString("base64url");
    const signature = crypto
      .createHmac("sha256", this.signingSecret)
      .update(`qlx_session.${payload}`)
      .digest("base64url");
    return `qlx_session.${payload}.${signature}`;
  }

  validateSessionToken(token: string, clock: Clock = this.clock): SessionValidation | null {
    if (typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== "qlx_session") return null;
    const [, payloadPart, signaturePart] = parts;
    const expected = crypto
      .createHmac("sha256", this.signingSecret)
      .update(`qlx_session.${payloadPart}`)
      .digest("base64url");
    if (!timingSafeEqualString(signaturePart, expected)) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const payload = parsed as Record<string, unknown>;
    if (
      payload.v !== 1 ||
      payload.typ !== "session" ||
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string" ||
      typeof payload.iat !== "number" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    const now = clock.now();
    if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
    if (payload.iat > now + this.clockSkewMs || now > payload.exp + this.clockSkewMs) return null;

    this.ensureSchema();
    const row = getDatabase()
      .prepare("SELECT * FROM auth_sessions WHERE id = ?")
      .get(payload.sid) as SessionRow | undefined;
    if (!row || row.address !== payload.sub || row.revoked_at !== null) return null;
    if (now > row.expires_at + this.clockSkewMs) return null;
    return { userId: row.address, sessionId: row.id, expiresAt: payload.exp };
  }

  refresh(refreshToken: string, clock: Clock = this.clock): SessionResult {
    if (typeof refreshToken !== "string" || refreshToken.length < 20) {
      throw new AuthError("INVALID_REFRESH_TOKEN", "Invalid refresh token", 401);
    }
    this.ensureSchema();
    const db = getDatabase();
    const now = clock.now();
    const oldHash = sha256(refreshToken);
    const row = db
      .prepare("SELECT * FROM auth_sessions WHERE refresh_token_hash = ?")
      .get(oldHash) as SessionRow | undefined;
    if (!row || row.revoked_at !== null) {
      throw new AuthError("INVALID_REFRESH_TOKEN", "Invalid refresh token", 401);
    }
    if (now > row.refresh_expires_at + this.clockSkewMs) {
      throw new AuthError("REFRESH_TOKEN_EXPIRED", "Refresh token has expired", 401);
    }
    const newRefreshToken = crypto.randomBytes(32).toString("base64url");
    const newHash = sha256(newRefreshToken);
    const expiresAt = now + this.sessionTtlMs;
    const refreshExpiresAt = now + this.refreshTtlMs;
    const updated = db
      .prepare(
        `UPDATE auth_sessions
         SET refresh_token_hash = ?, expires_at = ?, refresh_expires_at = ?, updated_at = ?
         WHERE id = ? AND refresh_token_hash = ? AND revoked_at IS NULL`
      )
      .run(newHash, expiresAt, refreshExpiresAt, now, row.id, oldHash);
    if (updated.changes !== 1) {
      throw new AuthError("INVALID_REFRESH_TOKEN", "Invalid refresh token", 401);
    }
    return this.buildSessionResult(row.address, row.id, newRefreshToken, now, expiresAt, refreshExpiresAt);
  }

  revokeSession(sessionId: string, clock: Clock = this.clock): boolean {
    this.ensureSchema();
    const result = getDatabase()
      .prepare("UPDATE auth_sessions SET revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(clock.now(), clock.now(), sessionId);
    return result.changes === 1;
  }

  revokeByRefreshToken(refreshToken: string, clock: Clock = this.clock): boolean {
    if (typeof refreshToken !== "string" || refreshToken.length < 20) return false;
    this.ensureSchema();
    const result = getDatabase()
      .prepare(
        "UPDATE auth_sessions SET revoked_at = ?, updated_at = ? WHERE refresh_token_hash = ? AND revoked_at IS NULL"
      )
      .run(clock.now(), clock.now(), sha256(refreshToken));
    return result.changes === 1;
  }
}

export const sessionService = new SessionService();
