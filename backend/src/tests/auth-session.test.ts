import crypto from "crypto";
import request from "supertest";
import app from "../app";
import { load } from "../config";
import { getDatabase } from "../lib/database";
import { notificationService } from "../services/notificationService";
import { NotificationType } from "../types/contract";
import {
  AuthError,
  CHALLENGE_TTL_MS,
  CLOCK_SKEW_MS,
  SESSION_TTL_MS,
  SessionService,
  decodeStellarAddress,
  sessionService,
  verifyEd25519Signature,
} from "../services/sessionService";
import { FrozenClock } from "../services/clock";
import {
  authChallengeAddressLimiter,
  authChallengeIpLimiter,
} from "../middleware/rate-limit";
import { RateLimiterRes } from "rate-limiter-flexible";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

function privateKeyFromSeed(seedHex: string): crypto.KeyObject {
  return crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seedHex, "hex")]),
    format: "der",
    type: "pkcs8",
  });
}

function sign(privateKey: crypto.KeyObject, message: string): string {
  return crypto.sign(null, Buffer.from(message, "utf8"), privateKey).toString("base64");
}

function hash(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

const VECTOR = {
  seed: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  publicKey: "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664",
  address: "GB43KVROR7TFJ6KAPCYRF2FJROTZAH4FHLTJLPWX4DRZCC5NASLGITR6",
  message:
    "quicklendx.test wants you to sign in with your Stellar account:\n" +
    "GB43KVROR7TFJ6KAPCYRF2FJROTZAH4FHLTJLPWX4DRZCC5NASLGITR6\n\n" +
    "Nonce: fixed-vector-nonce\n" +
    "Issued At: 2026-01-01T00:00:00.000Z\n" +
    "Expiration Time: 2026-01-01T00:05:00.000Z",
  signatureBase64:
    "pptwrETmNObia74dw28UdIS1ZRWghD0iwTBEld4hPQyUSX5FjFhvnILgQXQQ6szb107WCEuMQQ26VaZkltz4Dg==",
  signatureHex:
    "a69b70ac44e634e6e26bbe1dc36f147484b56515a0843d22c1304495de213d0c94497e458c586f9c82e0417410eaccdbd74ed6084b8c410dba55a66496dcf80e",
};

const OTHER = {
  seed: "21201f1e1d1c1b1a191817161514131211100f0e0d0c0b0a0908070605040302",
  publicKey: "cab7d960c346de219dfdc1db72ac5de98f92873ad1b3c656189d12c6d6be1fe2",
  address: "GDFLPWLAYNDN4IM57XA5W4VMLXUY7EUHHLI3HRSWDCORFRWWXYP6FSVH",
};

const keyA = privateKeyFromSeed(VECTOR.seed);
const keyB = privateKeyFromSeed(OTHER.seed);

function cleanupAuthRows(): void {
  const db = getDatabase();
  db.prepare(
    "DELETE FROM auth_challenges WHERE address IN (?, ?)"
  ).run(VECTOR.address, OTHER.address);
  db.prepare(
    "DELETE FROM auth_sessions WHERE address IN (?, ?)"
  ).run(VECTOR.address, OTHER.address);
}

async function login(address: string, privateKey: crypto.KeyObject, challengeOverrides: Record<string, unknown> = {}) {
  const challengeRes = await request(app)
    .post("/api/v1/auth/challenge")
    .send({ address, ...challengeOverrides });
  expect(challengeRes.status).toBe(200);
  const sessionRes = await request(app)
    .post("/api/v1/auth/session")
    .send({
      address,
      challenge: challengeRes.body.challenge,
      signature: sign(privateKey, challengeRes.body.challenge),
    });
  expect(sessionRes.status).toBe(200);
  return { challengeRes, sessionRes };
}

describe("wallet challenge sign-in and signed sessions", () => {
  beforeAll(() => {
    // Lazily create the auth + notification tables for this database.
    sessionService.createSession(VECTOR.address);
    sessionService.createSession(OTHER.address);
    cleanupAuthRows();
    const db = getDatabase();
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_notification_preferences (
        user_id TEXT PRIMARY KEY,
        email_enabled INTEGER NOT NULL DEFAULT 1,
        email_address TEXT,
        notify_invoice_funded INTEGER NOT NULL DEFAULT 1,
        notify_payment_received INTEGER NOT NULL DEFAULT 1,
        notify_dispute_opened INTEGER NOT NULL DEFAULT 1,
        notify_dispute_resolved INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
    `);
    notificationService.updateUserPreferences(VECTOR.address, {
      email_enabled: true,
      email_address: "wallet-a@example.com",
      notifications: {
        [NotificationType.InvoiceFunded]: true,
        [NotificationType.PaymentReceived]: true,
        [NotificationType.DisputeOpened]: true,
        [NotificationType.DisputeResolved]: true,
      },
    });
    cleanupAuthRows();
  });

  beforeEach(() => {
    cleanupAuthRows();
  });

  describe("Stellar address decoding and Ed25519 verification", () => {
    it("decodes a fixed G-address vector and verifies its fixed signature", () => {
      expect(decodeStellarAddress(VECTOR.address).toString("hex")).toBe(VECTOR.publicKey);
      expect(verifyEd25519Signature(VECTOR.address, VECTOR.message, VECTOR.signatureBase64)).toBe(true);
      expect(verifyEd25519Signature(VECTOR.address, VECTOR.message, VECTOR.signatureHex)).toBe(true);
      expect(decodeStellarAddress(OTHER.address).toString("hex")).toBe(OTHER.publicKey);
    });

    it("rejects a modified checksum, invalid version byte, and malformed base32", () => {
      const badChecksum = VECTOR.address.slice(0, -1) + (VECTOR.address.endsWith("A") ? "B" : "A");
      expect(() => decodeStellarAddress(badChecksum)).toThrow(AuthError);
      const invalidChars = "G" + "1".repeat(55);
      expect(() => decodeStellarAddress(invalidChars)).toThrow(/Invalid Stellar address/);

      // Re-encode a 35-byte payload with a non-0x30 version byte and valid CRC.
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
      const base32Encode = (buf: Buffer): string => {
        let bits = 0;
        let value = 0;
        let out = "";
        for (const byte of buf) {
          value = (value << 8) | byte;
          bits += 8;
          while (bits >= 5) {
            out += alphabet[(value >>> (bits - 5)) & 31];
            bits -= 5;
          }
        }
        if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
        return out;
      };
      function crc16(buf: Buffer): number {
        let crc = 0;
        for (const byte of buf) {
          crc ^= byte << 8;
          for (let i = 0; i < 8; i++) {
            crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
          }
        }
        return crc & 0xffff;
      }
      const payload = Buffer.concat([Buffer.from([0x31]), Buffer.from(VECTOR.publicKey, "hex")]);
      const crc = crc16(payload);
      const badVersion = base32Encode(Buffer.concat([payload, Buffer.from([crc & 0xff, crc >> 8])]));
      expect(() => decodeStellarAddress(badVersion)).toThrow(AuthError);
    });

    it("rejects a signature from the wrong key or over a modified message", () => {
      expect(verifyEd25519Signature(VECTOR.address, VECTOR.message, sign(keyB, VECTOR.message))).toBe(false);
      expect(verifyEd25519Signature(VECTOR.address, `${VECTOR.message} `, sign(keyA, VECTOR.message))).toBe(false);
      expect(verifyEd25519Signature(VECTOR.address, VECTOR.message, "not-a-signature")).toBe(false);
    });
  });

  describe("HTTP challenge and session flow", () => {
    it("rejects raw addresses as Bearer tokens on notifications and exports", async () => {
      const notifications = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${VECTOR.address}`);
      expect(notifications.status).toBe(401);
      expect(notifications.body.error).toMatchObject({ code: "UNAUTHORIZED", message: expect.any(String) });

      const exportsRes = await request(app)
        .post("/api/v1/exports/generate")
        .set("Authorization", `Bearer ${VECTOR.address}`)
        .send({});
      expect(exportsRes.status).toBe(401);
      expect(exportsRes.body.error).toMatchObject({ code: "UNAUTHORIZED", message: expect.any(String) });
    });

    it("issues a domain-bound challenge and rejects invalid addresses", async () => {
      const invalid = await request(app).post("/api/v1/auth/challenge").send({ address: "not-an-address" });
      expect(invalid.status).toBe(400);

      const res = await request(app).post("/api/v1/auth/challenge").send({ address: VECTOR.address });
      expect(res.status).toBe(200);
      expect(res.body.address).toBe(VECTOR.address);
      expect(res.body.challenge).toContain("Nonce: ");
      expect(res.body.challenge).toContain(res.body.nonce);
      expect(res.body.challenge).toContain(VECTOR.address);
      expect(typeof res.body.domain).toBe("string");
    });

    it("rejects the wrong key without burning the challenge, then accepts the right key", async () => {
      const challengeRes = await request(app)
        .post("/api/v1/auth/challenge")
        .send({ address: VECTOR.address });
      const challenge = challengeRes.body.challenge;

      const wrongKey = await request(app)
        .post("/api/v1/auth/session")
        .send({ address: VECTOR.address, challenge, signature: sign(keyB, challenge) });
      expect(wrongKey.status).toBe(401);
      expect(wrongKey.body.error.code).toBe("INVALID_SIGNATURE");

      const valid = await request(app)
        .post("/api/v1/auth/session")
        .send({ address: VECTOR.address, challenge, signature: sign(keyA, challenge) });
      expect(valid.status).toBe(200);
      expect(typeof valid.body.token).toBe("string");
      expect(valid.body.token).toBe(valid.body.session_token);
      expect(valid.body.token_type).toBe("Bearer");
      expect(valid.body.address).toBe(VECTOR.address);
      expect(typeof valid.body.refresh_token).toBe("string");
    });

    it("rejects a reused challenge", async () => {
      const challengeRes = await request(app)
        .post("/api/v1/auth/challenge")
        .send({ address: VECTOR.address });
      const challenge = challengeRes.body.challenge;
      const signature = sign(keyA, challenge);

      const first = await request(app)
        .post("/api/v1/auth/session")
        .send({ address: VECTOR.address, challenge, signature });
      expect(first.status).toBe(200);

      const replay = await request(app)
        .post("/api/v1/auth/session")
        .send({ address: VECTOR.address, challenge, signature });
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe("CHALLENGE_USED");
    });

    it("rejects a challenge presented for another address", async () => {
      const challengeRes = await request(app)
        .post("/api/v1/auth/challenge")
        .send({ address: VECTOR.address });
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({
          address: OTHER.address,
          challenge: challengeRes.body.challenge,
          signature: sign(keyB, challengeRes.body.challenge),
        });
      expect(res.status).toBe(401);
    });

    it("authorises notifications and exports for the session's address only", async () => {
      const { sessionRes } = await login(VECTOR.address, keyA);
      const tokenA = sessionRes.body.token;
      const tokenB = (await login(OTHER.address, keyB)).sessionRes.body.token;

      const ownPrefs = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(ownPrefs.status).toBe(200);
      expect(ownPrefs.body.email_address).toBe("wallet-a@example.com");

      const crossPrefs = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${tokenB}`);
      expect(crossPrefs.status).toBe(403);

      const ownExport = await request(app)
        .post("/api/v1/exports/generate")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({});
      expect(ownExport.status).toBe(200);
      expect(ownExport.body.success).toBe(true);
      // Export token is bound to the session address.
      const downloadToken = ownExport.body.download_url.split("/download/")[1];
      const payload = JSON.parse(Buffer.from(downloadToken, "base64").toString("utf8"));
      expect(JSON.parse(payload.payload).userId).toBe(VECTOR.address);

      const tampered = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${tokenA.slice(0, -1)}${tokenA.endsWith("a") ? "b" : "a"}`);
      expect(tampered.status).toBe(401);
    });

    it("rotates refresh tokens, rejects replay, and stores only the token hash", async () => {
      const { sessionRes } = await login(VECTOR.address, keyA);
      const firstRefresh = sessionRes.body.refresh_token;

      const refreshed = await request(app)
        .post("/api/v1/auth/refresh")
        .send({ refresh_token: firstRefresh });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.refresh_token).not.toBe(firstRefresh);
      expect(refreshed.body.token).not.toBe(sessionRes.body.token);

      const row = getDatabase()
        .prepare("SELECT refresh_token_hash FROM auth_sessions WHERE id = ?")
        .get(refreshed.body.session_id) as { refresh_token_hash: string };
      expect(row.refresh_token_hash).toBe(hash(refreshed.body.refresh_token));
      expect(row.refresh_token_hash).not.toBe(refreshed.body.refresh_token);

      const replay = await request(app)
        .post("/api/v1/auth/refresh")
        .send({ refresh_token: firstRefresh });
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe("INVALID_REFRESH_TOKEN");

      const oldSessionStillWorks = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${refreshed.body.token}`);
      expect(oldSessionStillWorks.status).toBe(200);
    });

    it("logout/revoke invalidates the session and its refresh token", async () => {
      const { sessionRes } = await login(VECTOR.address, keyA);
      const token = sessionRes.body.token;
      const refreshToken = sessionRes.body.refresh_token;

      const before = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${token}`);
      expect(before.status).toBe(200);

      const logout = await request(app)
        .post("/api/v1/auth/logout")
        .set("Authorization", `Bearer ${token}`)
        .send({});
      expect(logout.status).toBe(200);

      const after = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${token}`);
      expect(after.status).toBe(401);

      const refreshAfter = await request(app)
        .post("/api/v1/auth/refresh")
        .send({ refresh_token: refreshToken });
      expect(refreshAfter.status).toBe(401);
    });

    it("rate-limits challenge issuance per IP and per address", async () => {
      const rej = new RateLimiterRes();
      (rej as any).msBeforeNext = 60000;
      (rej as any).remainingPoints = 0;

      const ipSpy = jest.spyOn(authChallengeIpLimiter, "consume").mockRejectedValueOnce(rej);
      const ipBlocked = await request(app)
        .post("/api/v1/auth/challenge")
        .send({ address: VECTOR.address });
      expect(ipBlocked.status).toBe(429);
      expect(ipBlocked.headers["retry-after"]).toBe("60");
      ipSpy.mockRestore();

      const addrSpy = jest.spyOn(authChallengeAddressLimiter, "consume").mockRejectedValueOnce(rej);
      const addrBlocked = await request(app)
        .post("/api/v1/auth/challenge")
        .send({ address: VECTOR.address });
      expect(addrBlocked.status).toBe(429);
      expect(addrBlocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
      addrSpy.mockRestore();
    });

    it("rejects an expired session on protected routes", async () => {
      const { sessionRes } = await login(VECTOR.address, keyA);
      const token = sessionRes.body.token;
      getDatabase()
        .prepare("UPDATE auth_sessions SET expires_at = ? WHERE id = ?")
        .run(Date.now() - 60_000, sessionRes.body.session_id);
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${VECTOR.address}`)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(401);
    });
  });

  describe("service expiry, clock skew and configuration", () => {
    it("uses clock.ts for challenge expiry and session expiry", () => {
      const clock = new FrozenClock(1_000_000);
      const service = new SessionService({
        clock,
        signingSecret: "test-session-signing-secret-32-chars",
        domain: "quicklendx.test",
      });
      const challenge = service.createChallenge(VECTOR.address, clock);
      expect(challenge.domain).toBe("quicklendx.test");

      clock.advance(CHALLENGE_TTL_MS + CLOCK_SKEW_MS + 1);
      let expiredError: unknown;
      try {
        service.verifyChallenge(
          { address: VECTOR.address, challenge: challenge.challenge, signature: sign(keyA, challenge.challenge) },
          clock
        );
      } catch (error) {
        expiredError = error;
      }
      expect(expiredError).toMatchObject({ code: "CHALLENGE_EXPIRED" });

      const freshClock = new FrozenClock(2_000_000);
      const fresh = new SessionService({
        clock: freshClock,
        signingSecret: "test-session-signing-secret-32-chars",
        domain: "quicklendx.test",
      });
      const session = fresh.createSession(VECTOR.address, freshClock);
      expect(fresh.validateSessionToken(session.token, freshClock)).toMatchObject({ userId: VECTOR.address });

      // Within clock skew tolerance the session is still accepted.
      freshClock.advance(SESSION_TTL_MS + CLOCK_SKEW_MS - 1);
      expect(fresh.validateSessionToken(session.token, freshClock)).not.toBeNull();
      freshClock.advance(2);
      expect(fresh.validateSessionToken(session.token, freshClock)).toBeNull();
    });

    it("rejects tokens signed with a different secret", () => {
      const clock = new FrozenClock(3_000_000);
      const issuer = new SessionService({ clock, signingSecret: "issuer-secret-32-characters-long!!" });
      const verifier = new SessionService({ clock, signingSecret: "verifier-secret-32-characters-long" });
      const session = issuer.createSession(VECTOR.address, clock);
      expect(verifier.validateSessionToken(session.token, clock)).toBeNull();
    });

    it("requires SESSION_SIGNING_SECRET in production", () => {
      const prodEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        ADMIN_API_KEY: "a".repeat(32),
        WEBHOOK_SECRET: "b".repeat(16),
        EXPORT_SECRET: "c".repeat(32),
        NOTIFICATION_LINK_SECRET: "d".repeat(32),
      };
      expect(() => load(prodEnv)).toThrow(/SESSION_SIGNING_SECRET/);
      expect(() => load({ ...prodEnv, SESSION_SIGNING_SECRET: "e".repeat(32) })).not.toThrow();
    });
  });
});
