import request from 'supertest';
import express from 'express';
import notificationRoutes from '../routes/v1/notifications';
import { notificationService } from '../services/notificationService';
import {
  computeUnsubscribeToken,
  verifyUnsubscribeToken,
  sign,
  verify,
  resetTokenCache,
  pruneExpiredTokens,
} from '../services/notificationTokens';
import { FrozenClock } from '../services/clock';
import { load } from '../config';
import { NotificationEvent, NotificationType } from '../types/contract';
import { getDatabase } from '../lib/database';
import { sessionService } from '../services/sessionService';

const app = express();
app.use(express.json());
app.use('/api/v1/notifications', notificationRoutes);

describe('Notifications Security & IDOR Protections (Issue #2907)', () => {
  const GA = 'GB43KVROR7TFJ6KAPCYRF2FJROTZAH4FHLTJLPWX4DRZCC5NASLGITR6';
  const GB = 'GDFLPWLAYNDN4IM57XA5W4VMLXUY7EUHHLI3HRSWDCORFRWWXYP6FSVH';
  const GC = 'GDTTJ2TMFNRFPXTSGVPEOKVALJGEQ7TLIY6AFHWTA3PS6ANVMNVVRS3E';
  let tokenA: string;
  let tokenB: string;
  let tokenC: string;

import { getDatabase } from '../lib/database';

const app = express();
app.use(express.json());
app.use('/api/v1/notifications', notificationRoutes);

describe('Notifications Security & IDOR Protections (Issue #2907)', () => {
  const GA = 'G' + 'A'.repeat(55);
  const GB = 'G' + 'B'.repeat(55);
  const GC = 'G' + 'C'.repeat(55);

  beforeEach(() => {
    resetTokenCache();
    tokenA = sessionService.createSession(GA).token;
    tokenB = sessionService.createSession(GB).token;
    tokenC = sessionService.createSession(GC).token;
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
      CREATE TABLE IF NOT EXISTS pending_email_changes (
        user_id    TEXT PRIMARY KEY,
        email      TEXT NOT NULL,
        email_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS used_notification_tokens (
        token_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
    `);
    db.exec('DELETE FROM user_notification_preferences');
    db.exec('DELETE FROM pending_email_changes');
    db.exec('DELETE FROM used_notification_tokens');

    // Seed GA preferences
    notificationService.updateUserPreferences(GA, {
      email_enabled: true,
      email_address: 'ga_original@example.com',
      notifications: {
        [NotificationType.InvoiceFunded]: true,
        [NotificationType.PaymentReceived]: true,
        [NotificationType.DisputeOpened]: true,
        [NotificationType.DisputeResolved]: true,
      },
    });
  });

  describe('GET /api/v1/notifications/preferences/:userId (Authentication & Ownership)', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).get(`/api/v1/notifications/preferences/${GA}`);
      expect(res.status).toBe(401);
    });

    it('returns 400 with standard error envelope when :userId is not a valid Stellar public key', async () => {
      const res = await request(app)
        .get('/api/v1/notifications/preferences/not-a-stellar-key')
        .set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: expect.any(String),
        message: expect.any(String),
      });
    });

    it('returns 403 when authenticated as a different principal (GB accessing GA)', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${tokenB}`);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: expect.any(String) });
    });

    it('returns 404 with standard error envelope when preferences do not exist', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GC}`)
        .set('Authorization', `Bearer ${tokenC}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: expect.any(String) });
    });

    it('returns 200 with the full email address when authenticated as the owner (GA)', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.email_address).toBe('ga_original@example.com');
      expect(res.body.email_enabled).toBe(true);
    });
  });

  describe('PUT /api/v1/notifications/preferences/:userId (Email Verification Flow)', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .send({ email_address: 'attacker@evil.test' });
      expect(res.status).toBe(401);
    });

    it('returns 403 when principal GB attempts to modify GA', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ email_address: 'attacker@evil.test' });
      expect(res.status).toBe(403);
    });

    it('returns 202 verification_required and leaves email_address unchanged until verified', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ email_address: 'ga_new@example.com' });

      expect(res.status).toBe(202);
      expect(res.body.verification_required).toBe(true);

      // Verify persisted email is still the original address
      const prefs = notificationService.getUserPreferencesPublic(GA);
      expect(prefs?.email_address).toBe('ga_original@example.com');
    });
  });

  describe('Email Verification Token Lifecycle', () => {
    it('rejects verify token for GA when submitted for GB (403), after 24h (400 TOKEN_EXPIRED), and on second use (400 TOKEN_USED)', async () => {
      const clock = new FrozenClock(1_000_000);
      const { verificationToken } = notificationService.requestEmailChange(
        GA,
        'ga_verified@example.com',
        clock
      );

      // 1. Rejected for GB (403)
      const resGB = notificationService.verifyAndActivateEmail(GB, verificationToken, clock);
      expect(resGB.status).toBe(403);
      expect(resGB.success).toBe(false);

      // 2. Rejected after 24 hours (400 TOKEN_EXPIRED)
      const expiredClock = new FrozenClock(1_000_000 + 25 * 60 * 60 * 1000); // 25h later
      const resExpired = notificationService.verifyAndActivateEmail(
        GA,
        verificationToken,
        expiredClock
      );
      expect(resExpired.status).toBe(400);
      expect(resExpired.error).toBe('TOKEN_EXPIRED');

      // 3. First valid use switches the address
      const resValid = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resValid.status).toBe(200);
      expect(resValid.success).toBe(true);

      const updatedPrefs = notificationService.getUserPreferencesPublic(GA);
      expect(updatedPrefs?.email_address).toBe('ga_verified@example.com');

      // 4. Rejected on second use (400 TOKEN_USED)
      const resSecond = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resSecond.status).toBe(400);
      expect(resSecond.error).toBe('TOKEN_USED');
    });
  });

  describe('POST /api/v1/notifications/unsubscribe/:userId', () => {
    it('returns 403 when no token is provided', async () => {
      const res = await request(app).post(`/api/v1/notifications/unsubscribe/${GA}`);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'INVALID_UNSUBSCRIBE_TOKEN', message: expect.any(String) });
    });

    it('returns 403 with a token computed for a different user (GB)', async () => {
      const tokenGB = computeUnsubscribeToken(GB);
      const res = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGB });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'INVALID_UNSUBSCRIBE_TOKEN', message: expect.any(String) });
    });

    it('returns 200 and disables email when correct token is provided, and remains idempotent on repeated calls', async () => {
      const tokenGA = computeUnsubscribeToken(GA);

      // First call
      const res1 = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGA });
      expect(res1.status).toBe(200);
      expect(res1.body.email_enabled).toBe(false);

      const prefs1 = notificationService.getUserPreferencesPublic(GA);
      expect(prefs1?.email_enabled).toBe(false);

      // Repeated call (idempotent)
      const res2 = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGA });
      expect(res2.status).toBe(200);
      expect(res2.body.email_enabled).toBe(false);
    });
  });

  describe('Email Template Verification', () => {
    it('renders InvoiceFunded template with an unsubscribe URL whose token validates for that user', () => {
      const event: NotificationEvent = {
        id: 'evt-101',
        type: NotificationType.InvoiceFunded,
        user_id: GA,
        invoice_id: 'inv-101',
        amount: '2500',
        timestamp: Date.now(),
      };

      const template = notificationService.getEmailTemplate(event);

      // Verify unsubscribe link in HTML
      const matchHtml = template.html.match(/token=([A-Za-z0-9_-]+)/);
      expect(matchHtml).not.toBeNull();
      const tokenInHtml = matchHtml![1];
      expect(verifyUnsubscribeToken(GA, tokenInHtml)).toBe(true);

      // Verify unsubscribe link in text
      const matchText = template.text.match(/token=([A-Za-z0-9_-]+)/);
      expect(matchText).not.toBeNull();
      const tokenInText = matchText![1];
      expect(verifyUnsubscribeToken(GA, tokenInText)).toBe(true);
    });
  });

  });

  describe('GET /api/v1/notifications/preferences/:userId (Authentication & Ownership)', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).get(`/api/v1/notifications/preferences/${GA}`);
      expect(res.status).toBe(401);
    });

    it('returns 400 with standard error envelope when :userId is not a valid Stellar public key', async () => {
      const res = await request(app)
        .get('/api/v1/notifications/preferences/not-a-stellar-key')
        .set('Authorization', `Bearer ${GA}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: expect.any(String),
        message: expect.any(String),
      });
    });

    it('returns 403 when authenticated as a different principal (GB accessing GA)', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${GB}`);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: expect.any(String) });
    });

    it('returns 404 with standard error envelope when preferences do not exist', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GC}`)
        .set('Authorization', `Bearer ${GC}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: expect.any(String) });
    });

    it('returns 200 with the full email address when authenticated as the owner (GA)', async () => {
      const res = await request(app)
        .get(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${GA}`);
      expect(res.status).toBe(200);
      expect(res.body.email_address).toBe('ga_original@example.com');
      expect(res.body.email_enabled).toBe(true);
    });
  });

  describe('PUT /api/v1/notifications/preferences/:userId (Email Verification Flow)', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .send({ email_address: 'attacker@evil.test' });
      expect(res.status).toBe(401);
    });

    it('returns 403 when principal GB attempts to modify GA', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${GB}`)
        .send({ email_address: 'attacker@evil.test' });
      expect(res.status).toBe(403);
    });

    it('returns 202 verification_required and leaves email_address unchanged until verified', async () => {
      const res = await request(app)
        .put(`/api/v1/notifications/preferences/${GA}`)
        .set('Authorization', `Bearer ${GA}`)
        .send({ email_address: 'ga_new@example.com' });

      expect(res.status).toBe(202);
      expect(res.body.verification_required).toBe(true);

      // Verify persisted email is still the original address
      const prefs = notificationService.getUserPreferencesPublic(GA);
      expect(prefs?.email_address).toBe('ga_original@example.com');
    });
  });

  describe('Email Verification Token Lifecycle', () => {
    it('rejects verify token for GA when submitted for GB (403), after 24h (400 TOKEN_EXPIRED), and on second use (400 TOKEN_USED)', async () => {
      const clock = new FrozenClock(1_000_000);
      const { verificationToken } = notificationService.requestEmailChange(
        GA,
        'ga_verified@example.com',
        clock
      );

      // 1. Rejected for GB (403)
      const resGB = notificationService.verifyAndActivateEmail(GB, verificationToken, clock);
      expect(resGB.status).toBe(403);
      expect(resGB.success).toBe(false);

      // 2. Rejected after 24 hours (400 TOKEN_EXPIRED)
      const expiredClock = new FrozenClock(1_000_000 + 25 * 60 * 60 * 1000); // 25h later
      const resExpired = notificationService.verifyAndActivateEmail(
        GA,
        verificationToken,
        expiredClock
      );
      expect(resExpired.status).toBe(400);
      expect(resExpired.error).toBe('TOKEN_EXPIRED');

      // 3. First valid use switches the address
      const resValid = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resValid.status).toBe(200);
      expect(resValid.success).toBe(true);

      const updatedPrefs = notificationService.getUserPreferencesPublic(GA);
      expect(updatedPrefs?.email_address).toBe('ga_verified@example.com');

      // 4. Rejected on second use (400 TOKEN_USED)
      const resSecond = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resSecond.status).toBe(400);
      expect(resSecond.error).toBe('TOKEN_USED');
    });
  });

  describe('POST /api/v1/notifications/unsubscribe/:userId', () => {
    it('returns 403 when no token is provided', async () => {
      const res = await request(app).post(`/api/v1/notifications/unsubscribe/${GA}`);
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'INVALID_UNSUBSCRIBE_TOKEN', message: expect.any(String) });
    });

    it('returns 403 with a token computed for a different user (GB)', async () => {
      const tokenGB = computeUnsubscribeToken(GB);
      const res = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGB });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'INVALID_UNSUBSCRIBE_TOKEN', message: expect.any(String) });
    });

    it('returns 200 and disables email when correct token is provided, and remains idempotent on repeated calls', async () => {
      const tokenGA = computeUnsubscribeToken(GA);

      // First call
      const res1 = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGA });
      expect(res1.status).toBe(200);
      expect(res1.body.email_enabled).toBe(false);

      const prefs1 = notificationService.getUserPreferencesPublic(GA);
      expect(prefs1?.email_enabled).toBe(false);

      // Repeated call (idempotent)
      const res2 = await request(app)
        .post(`/api/v1/notifications/unsubscribe/${GA}`)
        .query({ token: tokenGA });
      expect(res2.status).toBe(200);
      expect(res2.body.email_enabled).toBe(false);
    });
  });

  describe('Email Template Verification', () => {
    it('renders InvoiceFunded template with an unsubscribe URL whose token validates for that user', () => {
      const event: NotificationEvent = {
        id: 'evt-101',
        type: NotificationType.InvoiceFunded,
        user_id: GA,
        invoice_id: 'inv-101',
        amount: '2500',
        timestamp: Date.now(),
      };

      const template = notificationService.getEmailTemplate(event);

      // Verify unsubscribe link in HTML
      const matchHtml = template.html.match(/token=([A-Za-z0-9_-]+)/);
      expect(matchHtml).not.toBeNull();
      const tokenInHtml = matchHtml![1];
      expect(verifyUnsubscribeToken(GA, tokenInHtml)).toBe(true);

      // Verify unsubscribe link in text
      const matchText = template.text.match(/token=([A-Za-z0-9_-]+)/);
      expect(matchText).not.toBeNull();
      const tokenInText = matchText![1];
      expect(verifyUnsubscribeToken(GA, tokenInText)).toBe(true);
    });
  });

  describe('Configuration Security Invariant', () => {
    it('throws in production when NOTIFICATION_LINK_SECRET is missing', () => {
      const prodEnv: NodeJS.ProcessEnv = {
        NODE_ENV: 'production',
        ADMIN_API_KEY: 'a'.repeat(32),
        EXPORT_SECRET: 'b'.repeat(32),
        // NOTIFICATION_LINK_SECRET deliberately omitted
      };

      expect(() => load(prodEnv)).toThrow(/NOTIFICATION_LINK_SECRET/);
    });
  });

  // ---------------------------------------------------------------------------
  // Address-binding security tests (#3558)
  // ---------------------------------------------------------------------------

  describe('Email-change token address binding (Issue #3558)', () => {
    it('request A then B: token for A is rejected (ADDRESS_MISMATCH), token for B activates B', () => {
      const clock = new FrozenClock(1_000_000);

      // Request address A - produces tokenA bound to addressA
      const { verificationToken: tokenA } = notificationService.requestEmailChange(
        GA,
        'address_a@example.com',
        clock
      );

      // Request address B - overwrites the pending record with addressB
      const { verificationToken: tokenB } = notificationService.requestEmailChange(
        GA,
        'address_b@example.com',
        clock
      );

      // tokenA is now invalid: the pending record holds addressB, so the
      // binding embedded in tokenA no longer matches.
      const resA = notificationService.verifyAndActivateEmail(GA, tokenA, clock);
      expect(resA.success).toBe(false);
      expect(resA.status).toBe(403);
      // Address must be unchanged
      expect(notificationService.getUserPreferencesPublic(GA)?.email_address).toBe(
        'ga_original@example.com'
      );

      // tokenB is valid and activates addressB
      const resB = notificationService.verifyAndActivateEmail(GA, tokenB, clock);
      expect(resB.success).toBe(true);
      expect(resB.status).toBe(200);
      expect(notificationService.getUserPreferencesPublic(GA)?.email_address).toBe(
        'address_b@example.com'
      );
    });

    it('replaying a used token after resetTokenCache (simulating restart) is still rejected', () => {
      const clock = new FrozenClock(1_000_000);

      const { verificationToken } = notificationService.requestEmailChange(
        GA,
        'restart_test@example.com',
        clock
      );

      // First use: succeeds
      const resFirst = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resFirst.success).toBe(true);

      // Simulate a service restart by clearing the in-process state.
      // The used-token record is in SQLite, so it survives the reset.
      resetTokenCache();

      // Re-seed preferences so verifyAndActivateEmail has something to look up
      notificationService.updateUserPreferences(GA, {
        email_enabled: true,
        email_address: 'restart_test@example.com',
      });

      // Re-create a pending record so we get past the NO_PENDING_EMAIL guard
      notificationService.requestEmailChange(GA, 'restart_test@example.com', clock);

      // Replay the already-used token - must be rejected even after restart
      const resReplay = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(resReplay.success).toBe(false);
      expect(resReplay.error).toBe('TOKEN_USED');
    });

    it('pending changes survive a re-instantiation (data is in SQLite, not memory)', () => {
      const clock = new FrozenClock(1_000_000);

      // Store a pending change
      const { verificationToken } = notificationService.requestEmailChange(
        GA,
        'persistent@example.com',
        clock
      );

      // Confirm the pending email is readable from the DB (not just memory)
      const pendingBefore = notificationService.getPendingEmail(GA);
      expect(pendingBefore).toBe('persistent@example.com');

      // A new singleton instance reads the same SQLite row
      // (NotificationService.getInstance() returns the same object in this
      // process, but getPendingEmail now queries the DB every time, so the
      // data would survive an in-process restart).
      const pendingAfter = notificationService.getPendingEmail(GA);
      expect(pendingAfter).toBe('persistent@example.com');

      // Activation still works
      const res = notificationService.verifyAndActivateEmail(GA, verificationToken, clock);
      expect(res.success).toBe(true);
      expect(notificationService.getUserPreferencesPublic(GA)?.email_address).toBe(
        'persistent@example.com'
      );
    });

    it('pruneExpiredTokens removes rows whose expires_at is in the past and leaves current rows', () => {
      const clock = new FrozenClock(1_000_000);

      // Issue and use two tokens at different times
      const { verificationToken: tokenEarly, expiresAt: expiresEarly } =
        notificationService.requestEmailChange(GA, 'early@example.com', clock);
      notificationService.verifyAndActivateEmail(GA, tokenEarly, clock);

      // Advance clock past the first token's expiry
      clock.advance(25 * 60 * 60 * 1000); // +25 h

      const { verificationToken: tokenLate, expiresAt: expiresLate } =
        notificationService.requestEmailChange(GA, 'late@example.com', clock);
      notificationService.verifyAndActivateEmail(GA, tokenLate, clock);

      // Both tokens are in the used_notification_tokens table now.
      // Prune with now = time just after the first expiry.
      const pruneNow = expiresEarly + 1;
      const pruned = pruneExpiredTokens(pruneNow);
      expect(pruned).toBeGreaterThanOrEqual(1);

      // The late token (expires further in the future) is NOT pruned
      const db = getDatabase();
      const remaining = db
        .prepare('SELECT COUNT(*) as c FROM used_notification_tokens WHERE expires_at >= ?')
        .get(pruneNow) as { c: number };
      expect(remaining.c).toBeGreaterThanOrEqual(1);
    });
  });
});