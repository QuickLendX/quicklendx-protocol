import express from "express";
import supertest from "supertest";
import crypto from "crypto";
import webhookRouter from "../routes/v1/webhooks";
import {
  webhookSecretService,
  WebhookSecretService,
  WebhookSecretStore,
} from "../services/webhookSecretService";
import {
  webhookNonceStore,
  isWebhookIngestRequest,
  WEBHOOK_LEGACY_SIGNATURES_ENV,
} from "../middleware/webhook-verify";

const ROUTER_APP = express();
ROUTER_APP.use("/api/v1/webhooks", webhookRouter);

// Mirrors app.ts: the global JSON parser (with verify hook) is skipped for the
// webhook ingest path, so the route's express.raw() receives the exact bytes.
const globalJsonParser = express.json({
  verify: (req, _res, buf: Buffer) => {
    (req as express.Request).rawBody = buf;
  },
});
const PARSER_GATE_APP = express();
PARSER_GATE_APP.use((req, res, next) => {
  if (isWebhookIngestRequest(req)) {
    next();
    return;
  }
  globalJsonParser(req, res, next);
});
PARSER_GATE_APP.use("/api/v1/webhooks", webhookRouter);

const ORIGINAL_LEGACY = process.env[WEBHOOK_LEGACY_SIGNATURES_ENV];

type HeaderMap = Record<string, string>;

function rawBuffer(payload: Buffer | string): Buffer {
  return Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
}

function signedHeaders(
  service: WebhookSecretService,
  secret: string,
  subscriberId: string,
  payload: Buffer | string,
  overrides: { timestamp?: string; nonce?: string; algorithm?: string } = {}
): HeaderMap {
  const timestamp = overrides.timestamp ?? String(Date.now());
  const nonce = overrides.nonce ?? crypto.randomUUID();
  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.${nonce}.`, "utf8"),
    rawBuffer(payload),
  ]);
  const signature = service.computeSignature(signedPayload, secret);

  const headers: HeaderMap = {
    "x-webhook-subscriber-id": subscriberId,
    "x-webhook-signature": signature,
    "x-webhook-timestamp": timestamp,
    "x-webhook-nonce": nonce,
  };
  if (overrides.algorithm) {
    headers["x-webhook-signature-algorithm"] = overrides.algorithm;
  }
  return headers;
}

function postIngest(
  target: express.Express,
  subscriberPath: string,
  headers: HeaderMap,
  body: Buffer | string,
  contentType = "application/json"
) {
  let req = supertest(target)
    .post(`/api/v1/webhooks/ingest/${subscriberPath}`)
    .set("Content-Type", contentType);
  for (const [key, value] of Object.entries(headers)) {
    req = req.set(key, value);
  }
  return req.send(body);
}

describe("webhook ingest verification", () => {
  let service: WebhookSecretService;

  beforeEach(() => {
    const store = new WebhookSecretStore();
    service = new WebhookSecretService(store);
    (webhookSecretService as unknown as { store: WebhookSecretStore }).store =
      store;
    store._clear();
    webhookNonceStore._clearForTest();
    delete process.env[WEBHOOK_LEGACY_SIGNATURES_ENV];
  });

  afterAll(() => {
    if (ORIGINAL_LEGACY === undefined) {
      delete process.env[WEBHOOK_LEGACY_SIGNATURES_ENV];
    } else {
      process.env[WEBHOOK_LEGACY_SIGNATURES_ENV] = ORIGINAL_LEGACY;
    }
  });

  it("verifies the exact received bytes when JSON has extra whitespace", async () => {
    const { initial_secret } = service.registerSubscriber("ws-sub");
    // Compact re-serialisation would be {"event":"invoice.paid","amount":100},
    // so this signature only passes if the original bytes are verified.
    const rawBody = '{\n  "event": "invoice.paid",\n  "amount": 100\n}';
    const headers = signedHeaders(service, initial_secret, "ws-sub", rawBody);

    const res = await postIngest(PARSER_GATE_APP, "ws-sub", headers, rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      received: true,
      subscriber_id: "ws-sub",
      matched_secret: "primary",
    });
  });

  it("accepts a Unix-seconds timestamp as well as milliseconds", async () => {
    const { initial_secret } = service.registerSubscriber("sec-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const headers = signedHeaders(
      service,
      initial_secret,
      "sec-sub",
      rawBody,
      { timestamp: String(Math.floor(Date.now() / 1000)) }
    );

    const res = await postIngest(ROUTER_APP, "sec-sub", headers, rawBody);

    expect(res.status).toBe(200);
  });

  it("rejects a path subscriber that does not match the header with 401", async () => {
    const { initial_secret } = service.registerSubscriber("path-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const headers = signedHeaders(
      service,
      initial_secret,
      "path-sub",
      rawBody
    );

    const res = await postIngest(ROUTER_APP, "other-sub", headers, rawBody);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");
  });

  it("rejects a stale timestamp with 401", async () => {
    const { initial_secret } = service.registerSubscriber("stale-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const stale = String(Date.now() - 6 * 60 * 1000);
    const headers = signedHeaders(service, initial_secret, "stale-sub", rawBody, {
      timestamp: stale,
    });

    const res = await postIngest(ROUTER_APP, "stale-sub", headers, rawBody);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("EXPIRED_WEBHOOK_TIMESTAMP");
  });

  it("rejects a replayed nonce with 401 while accepting the first request", async () => {
    const { initial_secret } = service.registerSubscriber("replay-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const nonce = "fixed-nonce-1";
    const headers = signedHeaders(service, initial_secret, "replay-sub", rawBody, {
      nonce,
    });

    const first = await postIngest(ROUTER_APP, "replay-sub", headers, rawBody);
    const second = await postIngest(ROUTER_APP, "replay-sub", headers, rawBody);

    expect(first.status).toBe(200);
    expect(second.status).toBe(401);
    expect(second.body.error.code).toBe("REPLAY_DETECTED");
  });

  it("scopes nonce deduplication per subscriber", async () => {
    const first = service.registerSubscriber("scope-a");
    const second = service.registerSubscriber("scope-b");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const nonce = "shared-nonce";

    const a = await postIngest(
      ROUTER_APP,
      "scope-a",
      signedHeaders(service, first.initial_secret, "scope-a", rawBody, {
        nonce,
      }),
      rawBody
    );
    const b = await postIngest(
      ROUTER_APP,
      "scope-b",
      signedHeaders(service, second.initial_secret, "scope-b", rawBody, {
        nonce,
      }),
      rawBody
    );

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it("verifies an Ed25519 signature over the timestamped payload", async () => {
    service.registerSubscriber("ed-sub", 3600, "ed25519");
    const record = service.getRecord("ed-sub");
    expect(record).toBeDefined();

    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const timestamp = String(Date.now());
    const nonce = "ed25519-nonce";
    const signedPayload = Buffer.concat([
      Buffer.from(`${timestamp}.${nonce}.`, "utf8"),
      Buffer.from(rawBody, "utf8"),
    ]);
    const signature = service.signEd25519(
      signedPayload,
      record!.primary_secret
    );

    const res = await postIngest(
      ROUTER_APP,
      "ed-sub",
      {
        "x-webhook-subscriber-id": "ed-sub",
        "x-webhook-signature": signature,
        "x-webhook-timestamp": timestamp,
        "x-webhook-nonce": nonce,
        "x-webhook-signature-algorithm": "ed25519",
      },
      rawBody
    );

    expect(res.status).toBe(200);
    expect(res.body.matched_secret).toBe("primary");
  });

  it("rejects a body-only legacy signature when the toggle is off", async () => {
    const { initial_secret } = service.registerSubscriber("legacy-off-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const legacySignature = service.computeSignature(rawBody, initial_secret);

    const res = await postIngest(
      ROUTER_APP,
      "legacy-off-sub",
      {
        "x-webhook-subscriber-id": "legacy-off-sub",
        "x-webhook-signature": legacySignature,
      },
      rawBody
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MISSING_TIMESTAMP_HEADER");
  });

  it("accepts a body-only legacy signature only when WEBHOOK_LEGACY_SIGNATURES=true", async () => {
    const { initial_secret } = service.registerSubscriber("legacy-on-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const legacySignature = service.computeSignature(rawBody, initial_secret);
    const headers = {
      "x-webhook-subscriber-id": "legacy-on-sub",
      "x-webhook-signature": legacySignature,
    };

    process.env[WEBHOOK_LEGACY_SIGNATURES_ENV] = "true";
    const allowed = await postIngest(
      ROUTER_APP,
      "legacy-on-sub",
      headers,
      rawBody
    );

    process.env[WEBHOOK_LEGACY_SIGNATURES_ENV] = "false";
    const denied = await postIngest(
      ROUTER_APP,
      "legacy-on-sub",
      headers,
      rawBody
    );

    expect(allowed.status).toBe(200);
    expect(denied.status).toBe(400);
  });

  it("rejects a missing nonce when a timestamp is supplied", async () => {
    const { initial_secret } = service.registerSubscriber("partial-sub");
    const rawBody = JSON.stringify({ event: "invoice.paid" });
    const headers = signedHeaders(
      service,
      initial_secret,
      "partial-sub",
      rawBody
    );
    delete headers["x-webhook-nonce"];

    const res = await postIngest(ROUTER_APP, "partial-sub", headers, rawBody);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MISSING_NONCE_HEADER");
  });

  it("rejects a payload that is not valid JSON after signature verification", async () => {
    const { initial_secret } = service.registerSubscriber("bad-json-sub");
    const rawBody = "not-json";
    const headers = signedHeaders(
      service,
      initial_secret,
      "bad-json-sub",
      rawBody
    );

    const res = await postIngest(
      ROUTER_APP,
      "bad-json-sub",
      headers,
      rawBody
    );

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON_BODY");
  });
});
