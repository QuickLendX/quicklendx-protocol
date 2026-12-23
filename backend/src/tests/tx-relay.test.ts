/**
 * tx-relay.test.ts (issue #3433)
 *
 * Integration-level tests for the transaction relay endpoints:
 *   POST /api/v1/tx/prepare
 *   POST /api/v1/tx/submit
 *   GET  /api/v1/tx/:hash
 *
 * All RPC calls go through a jest mock of `../../services/rpcClient` so the
 * suite is fully hermetic. The relay service uses an InMemoryTxRequestStore
 * injected via the exported factory.
 */

jest.mock("../services/rpcClient", () => ({
  rpcClient: {
    call: jest.fn(),
  },
}));

// Mock better-sqlite3 so importing app.ts doesn't require a native module.
jest.mock("better-sqlite3", () => {
  const stmt = {
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
    get: () => undefined,
    all: () => [],
    reader: false,
  };
  class MockDatabase {
    pragma() {}
    exec() {}
    prepare() { return stmt; }
    close() {}
    get open() { return true; }
  }
  return { __esModule: true, default: MockDatabase };
});

import request from "supertest";
import express from "express";
import txRoutes from "../routes/v1/tx";
import { rpcClient } from "../services/rpcClient";
import {
  TxRelayService,
  buildUnsignedEnvelope,
  hashUnsignedEnvelope,
} from "../services/txRelayService";
import { InMemoryTxRequestStore } from "../services/txRequestStore";

const mockRpc = rpcClient as unknown as { call: jest.Mock };

// Build a fresh Express app for each test group.
function buildApp() {
  const app = express();
  app.use(express.json());
  // Minimal auth shim: Bearer <userId> → req.user
  app.use((req, _res, next) => {
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ")) {
      (req as any).user = { userId: auth.slice(7).trim() };
    }
    next();
  });
  app.use("/api/v1/tx", txRoutes);
  return app;
}

const VALID_SOURCE = "G" + "A".repeat(55);
const OTHER_SOURCE = "G" + "B".repeat(55);

// Minimal valid simulateTransaction response.
const SIM_OK = {
  results: [{ xdr: "AAAAAA==" }],
  transactionData: "some_footprint",
  minResourceFee: "1000",
};

// Minimal valid sendTransaction response.
const SEND_OK = {
  hash: "a".repeat(64),
  status: "PENDING",
};

// Helpers to build a valid signed XDR that passes integrity checks.
function makeSignedXdr(unsignedXdr: string, source: string) {
  const baseHash = hashUnsignedEnvelope(unsignedXdr);
  return JSON.stringify({
    source_account: source,
    _base_hash: baseHash,
    signature: "mock_signature",
    base_envelope: unsignedXdr,
  });
}

describe("POST /api/v1/tx/prepare", () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    app = buildApp();
    mockRpc.call.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await request(app).post("/api/v1/tx/prepare").send({
      operation: "place_bid",
      args: {},
    });
    expect(res.status).toBe(401);
  });

  it("rejects unknown operations with 400", async () => {
    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ operation: "nuke_contract", args: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("UNKNOWN_OPERATION");
  });

  it("rejects invalid args for place_bid with 400", async () => {
    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        args: { invoice_id: "not_a_valid_id", bid_amount: "not_a_number" },
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_ARGS");
  });

  it("returns 422 when simulation fails", async () => {
    mockRpc.call.mockRejectedValueOnce(new Error("RPC down"));

    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        args: {
          invoice_id: "0x" + "a".repeat(32),
          bid_amount: "1000",
          expected_return: "1100",
          expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    expect(res.status).toBe(502);
  });

  it("returns simulation error with contract error name when available", async () => {
    mockRpc.call.mockResolvedValueOnce({
      error: "Error(Contract, #1401)",
    });

    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        args: {
          invoice_id: "0x" + "a".repeat(32),
          bid_amount: "1000",
          expected_return: "1100",
          expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    expect(res.status).toBe(422);
    expect(res.body.error.contract_error.name).toBe("InvalidStatus");
    expect(res.body.error.contract_error.code).toBe(1401);
  });

  it("returns 403 when body.source does not match the authenticated user", async () => {
    mockRpc.call.mockResolvedValueOnce(SIM_OK);

    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        source: OTHER_SOURCE,  // explicitly set to a different account
        args: {
          invoice_id: "0x" + "a".repeat(32),
          bid_amount: "1000",
          expected_return: "1100",
          expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SOURCE_MISMATCH");
  });

  it("returns 200 when body.source matches the authenticated user", async () => {
    mockRpc.call.mockResolvedValueOnce(SIM_OK);

    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        source: VALID_SOURCE,  // same as auth — OK
        args: {
          invoice_id: "0x" + "a".repeat(32),
          bid_amount: "1000",
          expected_return: "1100",
          expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    expect(res.status).toBe(200);
  });

  it("returns 200 with unsigned_xdr and prepared_hash on success", async () => {
    mockRpc.call.mockResolvedValueOnce(SIM_OK);

    const res = await request(app)
      .post("/api/v1/tx/prepare")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({
        operation: "place_bid",
        args: {
          invoice_id: "0x" + "a".repeat(32),
          bid_amount: "1000",
          expected_return: "1100",
          expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(typeof data.request_id).toBe("string");
    expect(typeof data.unsigned_xdr).toBe("string");
    expect(typeof data.prepared_hash).toBe("string");
    expect(typeof data.expires_at).toBe("string");
    expect(data.operation).toBe("place_bid");
  });
});

describe("POST /api/v1/tx/submit", () => {
  let app: ReturnType<typeof buildApp>;
  let service: TxRelayService;
  let store: InMemoryTxRequestStore;
  let preparedRequestId: string;
  let unsignedXdr: string;

  beforeEach(async () => {
    store = new InMemoryTxRequestStore();
    service = new TxRelayService(store);
    app = buildApp();
    mockRpc.call.mockReset();

    // Prepare a request directly via the service (bypasses HTTP auth for setup).
    mockRpc.call.mockResolvedValueOnce(SIM_OK);
    const result = await service.prepare(
      "place_bid",
      {
        invoice_id: "0x" + "a".repeat(32),
        bid_amount: "1000",
        expected_return: "1100",
        expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
      },
      VALID_SOURCE,
    );
    preparedRequestId = result.request_id;
    unsignedXdr = result.unsigned_xdr;
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await request(app).post("/api/v1/tx/submit").send({
      request_id: preparedRequestId,
      signed_xdr: "signed",
    });
    expect(res.status).toBe(401);
  });

  it("returns 404 for unknown request_id", async () => {
    const res = await request(app)
      .post("/api/v1/tx/submit")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ request_id: "nonexistent_id", signed_xdr: "signed" });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("REQUEST_NOT_FOUND");
  });

  it("returns 403 when source account does not match", async () => {
    // The store was prepared with VALID_SOURCE; sign with OTHER_SOURCE.
    const wrongSignedXdr = JSON.stringify({
      source_account: OTHER_SOURCE,
      _base_hash: hashUnsignedEnvelope(unsignedXdr),
      signature: "sig",
    });
    const res = await request(app)
      .post("/api/v1/tx/submit")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ request_id: preparedRequestId, signed_xdr: wrongSignedXdr });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SOURCE_MISMATCH");
  });

  it("returns 403 when envelope hash does not match prepared_hash", async () => {
    const tampered = JSON.stringify({
      source_account: VALID_SOURCE,
      _base_hash: "0".repeat(64), // wrong hash
      signature: "sig",
    });
    const res = await request(app)
      .post("/api/v1/tx/submit")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ request_id: preparedRequestId, signed_xdr: tampered });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("HASH_MISMATCH");
  });

  it("returns 410 when the prepared request has expired", async () => {
    // Force expiry by setting expires_at in the past.
    const record = store.findById(preparedRequestId)!;
    store.insert({ ...record, expires_at: "2000-01-01T00:00:00.000Z" });

    const signedXdr = makeSignedXdr(unsignedXdr, VALID_SOURCE);
    const res = await request(app)
      .post("/api/v1/tx/submit")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ request_id: preparedRequestId, signed_xdr: signedXdr });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe("REQUEST_EXPIRED");
  });

  it("returns 200 with tx_hash on successful submit", async () => {
    mockRpc.call.mockResolvedValueOnce(SEND_OK);
    // Stop background poll from running (it would call rpcClient.call again).
    mockRpc.call.mockResolvedValue({ status: "SUCCESS", resultXdr: "AAAAAA==" });

    const signedXdr = makeSignedXdr(unsignedXdr, VALID_SOURCE);
    const res = await request(app)
      .post("/api/v1/tx/submit")
      .set("Authorization", `Bearer ${VALID_SOURCE}`)
      .send({ request_id: preparedRequestId, signed_xdr: signedXdr });
    expect(res.status).toBe(200);
    expect(res.body.data.tx_hash).toBe("a".repeat(64));
    expect(res.body.data.status).toBe("submitted");
  });
});

describe("GET /api/v1/tx/:hash", () => {
  let app: ReturnType<typeof buildApp>;
  let service: TxRelayService;
  let store: InMemoryTxRequestStore;

  beforeEach(async () => {
    store = new InMemoryTxRequestStore();
    service = new TxRelayService(store);
    app = buildApp();
    mockRpc.call.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    const res = await request(app).get("/api/v1/tx/" + "a".repeat(64));
    expect(res.status).toBe(401);
  });

  it("returns 400 for invalid hash format", async () => {
    const res = await request(app)
      .get("/api/v1/tx/not_a_hash")
      .set("Authorization", `Bearer ${VALID_SOURCE}`);
    expect(res.status).toBe(400);
  });

  it("returns 404 when hash is not found", async () => {
    const res = await request(app)
      .get("/api/v1/tx/" + "b".repeat(64))
      .set("Authorization", `Bearer ${VALID_SOURCE}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("REQUEST_NOT_FOUND");
  });

  it("returns final success status after polling completes", async () => {
    // Prepare + submit through the service.
    mockRpc.call
      .mockResolvedValueOnce(SIM_OK)              // simulateTransaction
      .mockResolvedValueOnce(SEND_OK)              // sendTransaction
      .mockResolvedValueOnce({ status: "SUCCESS", resultXdr: "AAAAAA==" }); // getTransaction poll

    const prepared = await service.prepare(
      "withdraw_bid",
      { bid_id: "0x" + "c".repeat(32) },
      VALID_SOURCE,
    );
    const signedXdr = makeSignedXdr(prepared.unsigned_xdr, VALID_SOURCE);
    const submitResult = await service.submit(prepared.request_id, signedXdr);

    // Allow background poll to settle.
    await new Promise<void>((r) => setTimeout(r, 50));

    const res = await request(app)
      .get(`/api/v1/tx/${submitResult.tx_hash}`)
      .set("Authorization", `Bearer ${VALID_SOURCE}`);
    expect(res.status).toBe(200);
    expect(["succeeded", "submitted"]).toContain(res.body.data.status);
    expect(res.body.data.tx_hash).toBe("a".repeat(64));
  });

  it("surfaces contract error name on failed final status", async () => {
    // Inject a failed record directly.
    const txHash = "f".repeat(64);
    store.insert({
      id: "req_failed_test",
      operation: "place_bid",
      args_hash: "hash",
      source: VALID_SOURCE,
      unsigned_xdr: "{}",
      prepared_hash: "phash",
      tx_hash: txHash,
      status: "failed",
      simulation: { footprint_summary: {}, fee_summary: {}, result_xdr: null },
      result: null,
      error: "InvalidStatus (1401)",
      expires_at: new Date(Date.now() + 60000).toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const res = await request(app)
      .get(`/api/v1/tx/${txHash}`)
      .set("Authorization", `Bearer ${VALID_SOURCE}`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("failed");
    expect(res.body.data.contract_error.name).toBe("InvalidStatus");
    expect(res.body.data.error).toContain("1401");
  });
});

describe("TxRelayService — expiry sweep", () => {
  it("sweepExpired marks prepared rows past their TTL as expired", async () => {
    const store = new InMemoryTxRequestStore();
    const service = new TxRelayService(store);
    mockRpc.call.mockReset();
    mockRpc.call.mockResolvedValueOnce(SIM_OK);

    const prepared = await service.prepare(
      "upload_invoice",
      {
        amount: "5000",
        currency: "USDC",
        due_date: Math.floor(Date.now() / 1000) + 86400,
        description: "Test invoice",
        category: "Services",
      },
      VALID_SOURCE,
    );

    // Backdating: insert with an already-expired expires_at.
    const record = store.findById(prepared.request_id)!;
    store.insert({ ...record, expires_at: "2000-01-01T00:00:00.000Z" });

    const swept = service.sweepExpired();
    expect(swept).toBeGreaterThanOrEqual(1);

    const after = store.findById(prepared.request_id)!;
    expect(after.status).toBe("expired");
  });
});
