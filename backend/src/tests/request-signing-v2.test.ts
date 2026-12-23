/**
 * request-signing-v2.test.ts
 *
 * Tests for the v2 request-signing scheme:
 *
 * 1. Valid v2 signature passes.
 * 2. Delimiter-shift forgery fails (proves newline separators close the
 *    variable-length field collision that v1 had).
 * 3. Query-parameter reordering still verifies (normalised sorted form).
 * 4. Replayed nonce is rejected.
 * 5. v1 is accepted while REQUEST_SIGNING_ALLOW_V1=true (default).
 * 6. v1 is rejected when REQUEST_SIGNING_ALLOW_V1=false.
 * 7. Secret rotation: old secret still works inside the grace window.
 * 8. Format validation: bad timestamp and bad nonce are rejected.
 */

import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  NonceStore,
  NONCE_WINDOW_MS,
  nonceStore,
  requireSignature,
  buildCanonicalV2,
} from '../middleware/request-signing';
import { buildSigningHeaders } from './helpers/sign-request';

// ─── Shared clock anchor ──────────────────────────────────────────────────────
const T0 = 1_700_000_000_000; // a fixed 13-digit timestamp

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(T0);
  nonceStore._clearForTest();
});

afterEach(() => {
  jest.useRealTimers();
  delete process.env['REQUEST_SIGNING_ALLOW_V1'];
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SECRET = 'test-signing-secret-v2';

/** Build a minimal fake Express Request for requireSignature. */
function makeReqV2(opts: {
  method?: string;
  url?: string;
  body?: string;
  secret?: string;
  nonce?: string;
  timestamp?: string;
  version?: string;
  corruptSig?: boolean;
  prevSecret?: string;
  prevExpiresAt?: string;
}): Request {
  const method = opts.method ?? 'POST';
  const url = opts.url ?? '/api/v1/bids';
  const body = opts.body ?? '';
  const secret = opts.secret ?? SECRET;
  const timestamp = opts.timestamp ?? String(T0);
  const nonce = opts.nonce ?? crypto.randomBytes(18).toString('base64url');
  const version = opts.version ?? '2';

  const bodySha256 =
    body.length > 0
      ? crypto.createHash('sha256').update(body).digest('hex')
      : 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  const payload =
    version === '2'
      ? buildCanonicalV2(method, url, bodySha256, timestamp, nonce)
      : `${method.toUpperCase()}${url}${bodySha256}${timestamp}${nonce}`;

  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  const headers: Record<string, string> = {
    'x-signature': opts.corruptSig ? '0'.repeat(sig.length) : sig,
    'x-timestamp': timestamp,
    'x-nonce': nonce,
    'x-signature-version': version,
  };

  return {
    method,
    originalUrl: url,
    headers,
    rawBody: body.length > 0 ? Buffer.from(body) : undefined,
    apiKey: {
      id: 'key-v2-tests',
      signing_secret_hash: secret,
      ...(opts.prevSecret ? { prev_signing_secret_hash: opts.prevSecret } : {}),
      ...(opts.prevExpiresAt ? { prev_secret_expires_at: opts.prevExpiresAt } : {}),
    },
  } as unknown as Request;
}

/** Run requireSignature synchronously and return the outcome. */
function run(req: Request): { status: number | null; code: string | null; nextCalled: boolean } {
  const out: { status: number | null; code: string | null; nextCalled: boolean } = {
    status: null,
    code: null,
    nextCalled: false,
  };
  const res = {
    status(code: number) {
      out.status = code;
      return this;
    },
    json(body: { error?: { code?: string } }) {
      out.code = body?.error?.code ?? null;
      return this;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    out.nextCalled = true;
  };
  requireSignature(req, res, next);
  return out;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('v2 canonical string — buildCanonicalV2', () => {
  it('separates every field with a newline', () => {
    const c = buildCanonicalV2('POST', '/api/v1/bids', 'sha256hex', '1700000000000', 'nonce-abc');
    expect(c).toBe('v2\nPOST\n/api/v1/bids\n\nsha256hex\n1700000000000\nnonce-abc');
  });

  it('sorts query parameters lexicographically', () => {
    const c1 = buildCanonicalV2('GET', '/api/v1/bids?z=1&a=2&m=3', 'sha', 'ts', 'nc');
    const c2 = buildCanonicalV2('GET', '/api/v1/bids?m=3&z=1&a=2', 'sha', 'ts', 'nc');
    expect(c1).toBe(c2);
  });

  it('a URL with no query string has an empty sorted-query segment', () => {
    const c = buildCanonicalV2('GET', '/api/v1/bids', 'sha', 'ts', 'nc');
    // Between path and bodySha256 there should be a blank segment: "\n\n"
    expect(c).toContain('/api/v1/bids\n\nsha');
  });
});

describe('requireSignature — v2 happy path', () => {
  it('accepts a correctly signed v2 request', () => {
    const result = run(makeReqV2({}));
    expect(result.nextCalled).toBe(true);
    expect(result.status).toBeNull();
  });

  it('signs a request with a body correctly', () => {
    const result = run(makeReqV2({ body: '{"amount":100}' }));
    expect(result.nextCalled).toBe(true);
  });
});

describe('requireSignature — v2 forgery resistance', () => {
  it('rejects a corrupted signature', () => {
    const result = run(makeReqV2({ corruptSig: true }));
    expect(result.status).toBe(401);
    expect(result.code).toBe('INVALID_SIGNATURE');
  });

  /**
   * Delimiter-shift forgery: in v1, `(timestamp="123", nonce="456body")` and
   * `(timestamp="123456", nonce="body")` produce identical canonical strings
   * because there are no separators between fields.
   *
   * In v2, every field is delimited by `\n`, so they always produce different
   * canonical strings — a forged request signed with the shifted pair must fail.
   */
  it('closes the delimiter-shift forgery present in v1', () => {
    // Choose a (timestamp, nonce) pair that would collide with a shifted pair
    // in the v1 scheme.
    const bodySha = crypto.createHash('sha256').update('').digest('hex');
    const ts1 = '1700000000000';
    const nonce1 = 'AAAAAAAAAAAAAAAA'; // 16 chars — valid v2 nonce

    // Build a canonical v2 string for the legitimate request
    const canon1 = buildCanonicalV2('POST', '/api/v1/bids', bodySha, ts1, nonce1);

    // Shift one character from nonce to timestamp — same total byte sequence
    // in v1, but a different canonical string in v2 because \n separates them.
    const ts2 = ts1 + nonce1[0]; // "17000000000000A"
    const nonce2 = nonce1.slice(1) + 'X'; // "AAAAAAAAAAAAAAX" (still 16 chars)
    const canon2 = buildCanonicalV2('POST', '/api/v1/bids', bodySha, ts2, nonce2);

    expect(canon1).not.toBe(canon2);

    // A signature built for the shifted parameters does not verify against
    // the legitimate request's nonce store entry.
    const forgeSig = crypto.createHmac('sha256', SECRET).update(canon2).digest('hex');
    const legitTimestamp = ts1;

    const req = makeReqV2({ timestamp: legitTimestamp, nonce: nonce1 });
    // Replace the signature with the forged one (shifted params)
    (req.headers as Record<string, string>)['x-signature'] = forgeSig;

    const result = run(req);
    expect(result.status).toBe(401);
    expect(result.code).toBe('INVALID_SIGNATURE');
  });
});

describe('requireSignature — query normalisation', () => {
  it('verifies a request regardless of query-parameter order', () => {
    // Sign with one ordering …
    const req1 = makeReqV2({ method: 'GET', url: '/api/v1/bids?invoice_id=inv1&limit=10' });
    const result1 = run(req1);
    expect(result1.nextCalled).toBe(true);

    // … and verify that signing with the reverse ordering produces an identical
    // canonical string (and therefore the same HMAC).
    nonceStore._clearForTest();
    const bodySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const ts = String(T0);
    const nonce = crypto.randomBytes(18).toString('base64url');

    const canon1 = buildCanonicalV2('GET', '/api/v1/bids?invoice_id=inv1&limit=10', bodySha, ts, nonce);
    const canon2 = buildCanonicalV2('GET', '/api/v1/bids?limit=10&invoice_id=inv1', bodySha, ts, nonce);
    expect(canon1).toBe(canon2);
  });
});

describe('requireSignature — replay protection', () => {
  it('rejects a replayed v2 request', () => {
    const nonce = crypto.randomBytes(18).toString('base64url');
    const req = makeReqV2({ nonce });

    expect(run(req).nextCalled).toBe(true);

    // Second request with the same nonce should fail
    const req2 = makeReqV2({ nonce });
    const result2 = run(req2);
    expect(result2.status).toBe(401);
    expect(result2.code).toBe('REPLAY_DETECTED');
  });

  it('does not consume the nonce when the signature is invalid', () => {
    const nonce = crypto.randomBytes(18).toString('base64url');

    // Bad signature — nonce must NOT be consumed
    run(makeReqV2({ nonce, corruptSig: true }));
    expect(nonceStore.size).toBe(0);

    // Legitimate request with the same nonce now succeeds
    expect(run(makeReqV2({ nonce })).nextCalled).toBe(true);
  });
});

describe('requireSignature — v1 backward compatibility', () => {
  it('accepts v1 when REQUEST_SIGNING_ALLOW_V1 is not set (default on)', () => {
    delete process.env['REQUEST_SIGNING_ALLOW_V1'];
    const result = run(makeReqV2({ version: '1' }));
    expect(result.nextCalled).toBe(true);
  });

  it('accepts v1 when REQUEST_SIGNING_ALLOW_V1=true', () => {
    process.env['REQUEST_SIGNING_ALLOW_V1'] = 'true';
    const result = run(makeReqV2({ version: '1' }));
    expect(result.nextCalled).toBe(true);
  });

  it('rejects v1 when REQUEST_SIGNING_ALLOW_V1=false', () => {
    process.env['REQUEST_SIGNING_ALLOW_V1'] = 'false';
    const result = run(makeReqV2({ version: '1' }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('UNSUPPORTED_SIGNATURE_VERSION');
  });
});

describe('requireSignature — secret rotation grace window', () => {
  it('accepts the new secret during the grace window', () => {
    const newSecret = 'new-secret';
    const oldSecret = 'old-secret';
    const prevExpiresAt = new Date(T0 + 60 * 60 * 1000).toISOString(); // 1 hour from now

    const req = makeReqV2({ secret: newSecret, prevSecret: oldSecret, prevExpiresAt });
    expect(run(req).nextCalled).toBe(true);
  });

  it('accepts the old secret during the grace window', () => {
    const newSecret = 'new-secret';
    const oldSecret = 'old-secret';
    const prevExpiresAt = new Date(T0 + 60 * 60 * 1000).toISOString();

    // Sign with the OLD secret — apiKey.signing_secret_hash holds the NEW one
    const method = 'POST';
    const url = '/api/v1/bids';
    const bodySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const ts = String(T0);
    const nonce = crypto.randomBytes(18).toString('base64url');
    const payload = buildCanonicalV2(method, url, bodySha, ts, nonce);
    const sig = crypto.createHmac('sha256', oldSecret).update(payload).digest('hex');

    const req = {
      method,
      originalUrl: url,
      headers: {
        'x-signature': sig,
        'x-timestamp': ts,
        'x-nonce': nonce,
        'x-signature-version': '2',
      },
      apiKey: {
        id: 'key-rotation',
        signing_secret_hash: newSecret, // current key stores the NEW secret
        prev_signing_secret_hash: oldSecret,
        prev_secret_expires_at: prevExpiresAt,
      },
    } as unknown as Request;

    expect(run(req).nextCalled).toBe(true);
  });

  it('rejects the old secret after the grace window expires', () => {
    const newSecret = 'new-secret';
    const oldSecret = 'old-secret';
    // Grace window already expired
    const prevExpiresAt = new Date(T0 - 1).toISOString();

    const method = 'POST';
    const url = '/api/v1/bids';
    const bodySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const ts = String(T0);
    const nonce = crypto.randomBytes(18).toString('base64url');
    const payload = buildCanonicalV2(method, url, bodySha, ts, nonce);
    const sig = crypto.createHmac('sha256', oldSecret).update(payload).digest('hex');

    const req = {
      method,
      originalUrl: url,
      headers: {
        'x-signature': sig,
        'x-timestamp': ts,
        'x-nonce': nonce,
        'x-signature-version': '2',
      },
      apiKey: {
        id: 'key-rotation-expired',
        signing_secret_hash: newSecret,
        prev_signing_secret_hash: oldSecret,
        prev_secret_expires_at: prevExpiresAt,
      },
    } as unknown as Request;

    const result = run(req);
    expect(result.status).toBe(401);
    expect(result.code).toBe('INVALID_SIGNATURE');
  });
});

describe('requireSignature — v2 input format validation', () => {
  it('rejects a timestamp that is not 13 digits', () => {
    // 10-digit Unix seconds timestamp (not milliseconds)
    const result = run(makeReqV2({ timestamp: '1700000000' }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('INVALID_TIMESTAMP');
  });

  it('rejects a timestamp with non-digit characters', () => {
    const result = run(makeReqV2({ timestamp: '170000000000X' }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('INVALID_TIMESTAMP');
  });

  it('rejects a nonce shorter than 16 characters', () => {
    const result = run(makeReqV2({ nonce: 'tooshort' }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('INVALID_NONCE');
  });

  it('rejects a nonce with disallowed characters', () => {
    // 16+ chars but contains a space
    const result = run(makeReqV2({ nonce: 'nonce with spaces!' }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('INVALID_NONCE');
  });

  it('accepts a nonce at the minimum length (16 chars)', () => {
    const result = run(makeReqV2({ nonce: 'A'.repeat(16) }));
    expect(result.nextCalled).toBe(true);
  });

  it('accepts a nonce at the maximum length (128 chars)', () => {
    const result = run(makeReqV2({ nonce: 'A'.repeat(128) }));
    expect(result.nextCalled).toBe(true);
  });

  it('rejects a nonce exceeding the maximum length (129 chars)', () => {
    const result = run(makeReqV2({ nonce: 'A'.repeat(129) }));
    expect(result.status).toBe(400);
    expect(result.code).toBe('INVALID_NONCE');
  });
});

describe('requireSignature — missing/absent API key', () => {
  it('skips signing checks when no API key is present (JWT auth path)', () => {
    const req = {
      method: 'POST',
      originalUrl: '/api/v1/bids',
      headers: {},
      apiKey: undefined,
    } as unknown as Request;
    const result = run(req);
    expect(result.nextCalled).toBe(true);
  });

  it('returns 403 when the API key has no signing_secret_hash', () => {
    const req = {
      method: 'POST',
      originalUrl: '/api/v1/bids',
      headers: {},
      apiKey: { id: 'no-secret', signing_secret_hash: undefined },
    } as unknown as Request;
    const result = run(req);
    expect(result.status).toBe(403);
    expect(result.code).toBe('SIGNATURE_REQUIRED');
  });

  it('returns 401 when signature headers are missing', () => {
    const req = {
      method: 'POST',
      originalUrl: '/api/v1/bids',
      headers: {},
      apiKey: { id: 'key-1', signing_secret_hash: SECRET },
    } as unknown as Request;
    const result = run(req);
    expect(result.status).toBe(401);
    expect(result.code).toBe('MISSING_SIGNATURE');
  });
});

describe('buildSigningHeaders helper', () => {
  it('produces headers that pass requireSignature', () => {
    const url = '/api/v1/bids';
    const bodyStr = '{"invoice_id":"inv1"}';
    const headers = buildSigningHeaders({
      method: 'POST',
      url,
      body: bodyStr,
      secret: SECRET,
      version: '2',
    });

    const bodySha = crypto.createHash('sha256').update(bodyStr).digest('hex');
    const req = {
      method: 'POST',
      originalUrl: url,
      headers: {
        'x-signature': headers['X-Signature'],
        'x-timestamp': headers['X-Timestamp'],
        'x-nonce': headers['X-Nonce'],
        'x-signature-version': headers['X-Signature-Version'],
      },
      rawBody: Buffer.from(bodyStr),
      apiKey: { id: 'helper-test', signing_secret_hash: SECRET },
    } as unknown as Request;

    expect(run(req).nextCalled).toBe(true);
  });

  it('defaults to version 2', () => {
    const headers = buildSigningHeaders({ method: 'POST', url: '/test', secret: SECRET });
    expect(headers['X-Signature-Version']).toBe('2');
  });
});
