import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import apiKeysRouter from '../routes/v1/api-keys';
import { apiKeyAuthMiddleware } from '../middleware/api-key-auth';
import { requireSignature, nonceStore } from '../middleware/request-signing';
import { db } from '../db/database';
import { apiKeyService } from '../services/api-key-service';
import { auditLogService } from '../services/audit-log';
import { hashApiKey } from '../models/api-key';
import { getDatabase, closeDatabase } from '../lib/database';

function buildSignedHeaders(
  method: string,
  reqPath: string,
  body: string,
  plaintextSecret: string
): Record<string, string> {
  const timestamp = Date.now().toString();
  const nonce = crypto.randomUUID();
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const payload = `${method.toUpperCase()}\n${reqPath}\n${timestamp}\n${nonce}\n${bodyHash}`;
  const signingKey = hashApiKey(plaintextSecret);
  const signature = crypto.createHmac('sha256', signingKey).update(payload).digest('hex');
  return {
    'X-Signature': signature,
    'X-Timestamp': timestamp,
    'X-Nonce': nonce,
  };
}

describe('API key self-service endpoints (/api/v1/api-keys/self)', () => {
  const TEST_DB_DIR = path.resolve(__dirname, '../../../.data');
  const TEST_DB_PATH = path.join(TEST_DB_DIR, `test-api-key-self-${crypto.randomUUID()}.db`);

  const app = express();
  app.use(express.json());
  app.use('/api/v1/api-keys', apiKeysRouter);
  // Protected probe endpoint to verify old & new signing secrets during grace window.
  app.post('/api/v1/signed-probe', apiKeyAuthMiddleware, requireSignature, (_req, res) => {
    res.json({ ok: true });
  });

  beforeAll(() => {
    process.env.DATABASE_PATH = TEST_DB_PATH;
    fs.mkdirSync(TEST_DB_DIR, { recursive: true });
    closeDatabase();
    const conn = getDatabase();

    conn.exec(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        key_hash TEXT NOT NULL,
        signing_secret_hash TEXT,
        prev_signing_secret_hash TEXT,
        prefix TEXT NOT NULL,
        name TEXT NOT NULL,
        scopes TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        expires_at TEXT,
        prev_secret_expires_at TEXT,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        revoked_at INTEGER,
        revoked_by TEXT
      )
    `);
    conn.exec(`
      CREATE TABLE IF NOT EXISTS api_key_audit_log (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        key_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        ip_address TEXT,
        endpoint TEXT,
        metadata TEXT
      )
    `);
  });

  afterAll(() => {
    closeDatabase();
    try {
      if (fs.existsSync(TEST_DB_PATH)) fs.unlinkSync(TEST_DB_PATH);
      try { fs.unlinkSync(TEST_DB_PATH + '-wal'); } catch {}
      try { fs.unlinkSync(TEST_DB_PATH + '-shm'); } catch {}
    } catch {}
  });

  beforeEach(() => {
    db.clear();
    nonceStore._clearForTest();
  });

  it('returns 401 when no API key is provided on any /self endpoint', async () => {
    const getRes = await request(app).get('/api/v1/api-keys/self');
    expect(getRes.status).toBe(401);

    const rotRes = await request(app).post('/api/v1/api-keys/self/rotate-signing-secret').send({});
    expect(rotRes.status).toBe(401);

    const revRes = await request(app).post('/api/v1/api-keys/self/revoke').send({});
    expect(revRes.status).toBe(401);
  });

  it('allows a non-admin key to introspect itself while hiding secret hashes', async () => {
    const created = await apiKeyService.createApiKey({
      name: 'Integrator Bid Key',
      scopes: ['write:bids'],
      created_by: 'integrator-1',
    });

    const res = await request(app)
      .get('/api/v1/api-keys/self')
      .set('Authorization', `Bearer ${created.plaintext_key}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: created.id,
      name: 'Integrator Bid Key',
      prefix: created.prefix,
      scopes: ['write:bids'],
      created_by: 'integrator-1',
      revoked: false,
      status: 'active',
      signing_secret: {
        present: true,
        prev_expires_at: null,
      },
    });
    expect(res.body.data.key_hash).toBeUndefined();
    expect(res.body.data.signing_secret_hash).toBeUndefined();
    expect(res.body.data.prev_signing_secret_hash).toBeUndefined();
    expect(res.body.data.plaintext_key).toBeUndefined();
    expect(res.body.data.plaintext_signing_secret).toBeUndefined();

    // Admin-only routes remain blocked for non-admin keys
    const adminRes = await request(app)
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${created.plaintext_key}`);
    expect(adminRes.status).toBe(403);
  });

  it('rotates its own signing secret once with no-store and keeps the old secret valid during the grace window', async () => {
    const created = await apiKeyService.createApiKey({
      name: 'Rotation Integrator Key',
      scopes: ['write:bids'],
      created_by: 'integrator-2',
    });
    const oldSecret = created.plaintext_signing_secret;

    const rotRes = await request(app)
      .post('/api/v1/api-keys/self/rotate-signing-secret')
      .set('Authorization', `Bearer ${created.plaintext_key}`)
      .send({ grace_window_hours: 12 });

    expect(rotRes.status).toBe(200);
    expect(rotRes.headers['cache-control']).toBe('no-store');
    const newSecret = rotRes.body.data.plaintext_signing_secret;
    expect(typeof newSecret).toBe('string');
    expect(newSecret.length).toBeGreaterThan(16);
    expect(newSecret).not.toBe(oldSecret);
    expect(rotRes.body.data.key_hash).toBeUndefined();
    expect(rotRes.body.data.signing_secret_hash).toBeUndefined();
    expect(rotRes.body.data.prev_signing_secret_hash).toBeUndefined();
    expect(rotRes.body.data.prev_secret_expires_at).toBeTruthy();

    // Subsequent GET /self reports grace window without leaking any plaintext secret
    const selfRes = await request(app)
      .get('/api/v1/api-keys/self')
      .set('Authorization', `Bearer ${created.plaintext_key}`);
    expect(selfRes.status).toBe(200);
    expect(selfRes.body.data.signing_secret.present).toBe(true);
    expect(selfRes.body.data.signing_secret.prev_expires_at).toBe(rotRes.body.data.prev_secret_expires_at);
    expect(selfRes.body.data.plaintext_signing_secret).toBeUndefined();

    // Old secret still verifies during the grace window
    const probeBody = JSON.stringify({ amount: 100 });
    const oldSigned = await request(app)
      .post('/api/v1/signed-probe')
      .set('Authorization', `Bearer ${created.plaintext_key}`)
      .set(buildSignedHeaders('POST', '/api/v1/signed-probe', probeBody, oldSecret))
      .send({ amount: 100 });
    expect(oldSigned.status).toBe(200);

    // New secret also verifies
    const newSigned = await request(app)
      .post('/api/v1/signed-probe')
      .set('Authorization', `Bearer ${created.plaintext_key}`)
      .set(buildSignedHeaders('POST', '/api/v1/signed-probe', probeBody, newSecret))
      .send({ amount: 100 });
    expect(newSigned.status).toBe(200);

    // Flush async audit log writes and verify actor/key_id are recorded without secret material
    await new Promise((resolve) => setImmediate(resolve));
    const logs = auditLogService.getLogsForKey(created.id);
    expect(logs.some((entry) => entry.event_type === 'rotated' && entry.actor === 'integrator-2')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain(newSecret);
    expect(JSON.stringify(logs)).not.toContain(oldSecret);
  });

  it('rejects out-of-range grace_window_hours on self-rotate', async () => {
    const created = await apiKeyService.createApiKey({
      name: 'Invalid Grace Key',
      scopes: ['write:bids'],
      created_by: 'integrator-3',
    });

    const res = await request(app)
      .post('/api/v1/api-keys/self/rotate-signing-secret')
      .set('Authorization', `Bearer ${created.plaintext_key}`)
      .send({ grace_window_hours: 200 });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('revokes itself and invalidates subsequent requests', async () => {
    const created = await apiKeyService.createApiKey({
      name: 'Self Revoke Key',
      scopes: ['write:bids'],
      created_by: 'integrator-4',
    });

    const revRes = await request(app)
      .post('/api/v1/api-keys/self/revoke')
      .set('Authorization', `Bearer ${created.plaintext_key}`)
      .send({});

    expect(revRes.status).toBe(200);
    expect(revRes.body.data).toMatchObject({
      success: true,
      apiKeyId: created.id,
      ownerId: 'integrator-4',
      wasAlreadyRevoked: false,
    });

    // Subsequent call with the revoked key fails with 401
    const afterRes = await request(app)
      .get('/api/v1/api-keys/self')
      .set('Authorization', `Bearer ${created.plaintext_key}`);
    expect(afterRes.status).toBe(401);

    await new Promise((resolve) => setImmediate(resolve));
    const logs = auditLogService.getLogsForKey(created.id);
    expect(logs.some((entry) => entry.event_type === 'revoked' && entry.actor === 'integrator-4')).toBe(true);
  });

  it('applies strict rate limiting to self-service mutation endpoints', async () => {
    const created = await apiKeyService.createApiKey({
      name: 'Rate Limit Key',
      scopes: ['write:bids'],
      created_by: 'integrator-5',
    });

    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await request(app)
        .post('/api/v1/api-keys/self/rotate-signing-secret')
        .set('Authorization', `Bearer ${created.plaintext_key}`)
        .set('X-Forwarded-For', '203.0.113.55')
        .send({ grace_window_hours: 200 });
      statuses.push(res.status);
    }

    expect(statuses).toContain(429);
  });
});
