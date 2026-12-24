import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import { load } from "../config";
import { Scheduler } from "../lib/scheduler";
import { InMemoryIngestionStore } from "../services/ingestion";
import {
  EventPoller,
  EVENT_POLLER_JOB,
  InMemoryPollerStateStore,
  KNOWN_CONTRACT_TOPICS,
  UNDECODABLE_EVENT_TYPE,
  eventIndexFromId,
  parseRetentionGapError,
  startEventPoller,
  toIndexedEvent,
  topicToEventType,
  type AlertSeverity,
  type BackfillRunLookup,
  type RpcCaller,
  type RpcContractEvent,
} from "../services/eventPoller";
import {
  ScValDecodeError,
  decodeScValBase64,
  encodeStrkey,
} from "../services/scValDecoder";

// ---------------------------------------------------------------------------
// XDR fixture builder (ScVal encoding, the inverse of scValDecoder)
// ---------------------------------------------------------------------------

function u32be(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}
function i32be(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n, 0);
  return b;
}
function opaque(data: Buffer): Buffer {
  const pad = (4 - (data.length % 4)) % 4;
  return Buffer.concat([u32be(data.length), data, Buffer.alloc(pad)]);
}

const MASK64 = (BigInt(1) << BigInt(64)) - BigInt(1);

const sc = {
  bool: (v: boolean) => Buffer.concat([i32be(0), i32be(v ? 1 : 0)]),
  void: () => i32be(1),
  u32: (n: number) => Buffer.concat([i32be(3), u32be(n)]),
  i32: (n: number) => Buffer.concat([i32be(4), i32be(n)]),
  u64: (v: bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64BE(v, 0);
    return Buffer.concat([i32be(5), b]);
  },
  i64: (v: bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(v, 0);
    return Buffer.concat([i32be(6), b]);
  },
  i128: (v: bigint) => {
    const b = Buffer.alloc(16);
    b.writeBigInt64BE(v >> BigInt(64), 0);
    b.writeBigUInt64BE(v & MASK64, 8);
    return Buffer.concat([i32be(10), b]);
  },
  u128: (v: bigint) => {
    const b = Buffer.alloc(16);
    b.writeBigUInt64BE(v >> BigInt(64), 0);
    b.writeBigUInt64BE(v & MASK64, 8);
    return Buffer.concat([i32be(9), b]);
  },
  bytes: (data: Buffer) => Buffer.concat([i32be(13), opaque(data)]),
  str: (s: string) =>
    Buffer.concat([i32be(14), opaque(Buffer.from(s, "utf8"))]),
  sym: (s: string) =>
    Buffer.concat([i32be(15), opaque(Buffer.from(s, "utf8"))]),
  vec: (items: Buffer[]) =>
    Buffer.concat([i32be(16), i32be(1), u32be(items.length), ...items]),
  map: (entries: Array<[Buffer, Buffer]>) =>
    Buffer.concat([
      i32be(17),
      i32be(1),
      u32be(entries.length),
      ...entries.flat(),
    ]),
  account: (key: Buffer) => Buffer.concat([i32be(18), i32be(0), i32be(0), key]),
  contract: (hash: Buffer) => Buffer.concat([i32be(18), i32be(1), hash]),
};

const b64 = (buf: Buffer) => buf.toString("base64");

function fieldMap(fields: Record<string, Buffer>): Buffer {
  return sc.map(Object.entries(fields).map(([k, v]) => [sc.sym(k), v]));
}

// ---------------------------------------------------------------------------
// Fake Soroban RPC
// ---------------------------------------------------------------------------

const CONTRACT_ID = encodeStrkey(2 << 3, Buffer.alloc(32, 7));
const OTHER_CONTRACT = encodeStrkey(2 << 3, Buffer.alloc(32, 9));
const INVOICE_ID = Buffer.alloc(32, 0xab);

function toid(ledger: number, tx: number, op = 0): string {
  const v =
    (BigInt(ledger) << BigInt(32)) | (BigInt(tx) << BigInt(12)) | BigInt(op);
  return v.toString().padStart(19, "0");
}

class FakeRpc implements RpcCaller {
  latest = 0;
  oldest = 1;
  readonly hashes = new Map<number, string>();
  events: RpcContractEvent[] = [];
  calls: Array<{ method: string; params: unknown }> = [];
  failuresLeft = 0;
  failure: Error = new Error("RPC HTTP Error: 503 Service Unavailable");
  /** Re-deliver the last event of the previous page at the start of the next page. */
  redeliverOverlap = false;
  private txCounter = 0;

  hashOf(seq: number): string {
    return this.hashes.get(seq) ?? `hash-${seq}`;
  }

  advanceTo(seq: number): void {
    this.latest = seq;
  }

  addEvent(
    ledger: number,
    topic: string | Buffer[],
    fields: Record<string, Buffer> | Buffer,
    opts: {
      contractId?: string;
      txHash?: string;
      seq?: number;
      successful?: boolean;
    } = {}
  ): RpcContractEvent {
    const tx = ++this.txCounter;
    const seq = opts.seq ?? 0;
    const topics = Array.isArray(topic) ? topic : [sc.sym(topic)];
    const value = Buffer.isBuffer(fields) ? fields : fieldMap(fields);
    const event: RpcContractEvent = {
      type: "contract",
      ledger,
      ledgerClosedAt: new Date(1_700_000_000_000 + ledger * 5000).toISOString(),
      contractId: opts.contractId ?? CONTRACT_ID,
      id: `${toid(ledger, tx)}-${String(seq).padStart(10, "0")}`,
      topic: topics.map(b64),
      value: b64(value),
      inSuccessfulContractCall: opts.successful ?? true,
      txHash: opts.txHash ?? `tx-${ledger}-${tx}`,
    };
    this.events.push(event);
    this.events.sort((a, b) => a.id.localeCompare(b.id));
    if (ledger > this.latest) this.latest = ledger;
    return event;
  }

  async call<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params });
    if (this.failuresLeft > 0) {
      this.failuresLeft--;
      throw this.failure;
    }
    switch (method) {
      case "getLatestLedger":
        return {
          id: this.hashOf(this.latest),
          sequence: this.latest,
          protocolVersion: 23,
        } as T;
      case "getLedgers": {
        const p = params as { startLedger: number };
        if (p.startLedger < this.oldest || p.startLedger > this.latest) {
          throw new Error(
            "RPC Protocol Error: ledger not available (code: -32600)"
          );
        }
        return {
          ledgers: [
            { hash: this.hashOf(p.startLedger), sequence: p.startLedger },
          ],
          latestLedger: this.latest,
          oldestLedger: this.oldest,
        } as T;
      }
      case "getEvents":
        return this.getEvents(params as Record<string, any>) as T;
      default:
        throw new Error(`unexpected method ${method}`);
    }
  }

  private getEvents(params: Record<string, any>) {
    const limit: number = params.pagination?.limit ?? 100;
    const cursor: string | undefined = params.pagination?.cursor;
    const ids: string[] = params.filters?.[0]?.contractIds ?? [];
    let candidates = this.events.filter(
      (e) =>
        e.ledger <= this.latest &&
        (ids.length === 0 || ids.includes(e.contractId ?? ""))
    );
    if (cursor === undefined) {
      if ("startLedger" in params === false)
        throw new Error("startLedger required");
      if (params.startLedger < this.oldest) {
        throw new Error(
          `RPC Protocol Error: startLedger must be between the oldest ledger: ${this.oldest} ` +
            `and the latest ledger: ${this.latest} for this rpc instance. (code: -32600)`
        );
      }
      candidates = candidates.filter((e) => e.ledger >= params.startLedger);
    } else {
      if ("startLedger" in params)
        throw new Error("startLedger and cursor are exclusive");
      const idx = candidates.findIndex((e) => e.id === cursor);
      const from = this.redeliverOverlap ? idx : idx + 1;
      candidates = candidates.slice(Math.max(0, from));
    }
    const page = candidates.slice(0, limit);
    return {
      events: page,
      latestLedger: this.latest,
      oldestLedger: this.oldest,
      cursor:
        page.length > 0
          ? page[page.length - 1].id
          : `${toid(this.latest, 0)}-0000000000`,
    };
  }
}

interface Harness {
  rpc: FakeRpc;
  store: InMemoryIngestionStore;
  state: InMemoryPollerStateStore;
  alerts: Array<{ key: string; severity: AlertSeverity; message: string }>;
  warnings: Array<{ message: string; meta?: Record<string, unknown> }>;
  lags: number[];
  rollbacks: number[];
  overloaded: { value: boolean };
  backfillRuns: Map<string, ReturnType<BackfillRunLookup["getRun"]>>;
  poller: EventPoller;
}

function harness(
  overrides: Partial<ConstructorParameters<typeof EventPoller>[0]> = {},
  shared?: Pick<Harness, "rpc" | "store" | "state">
): Harness {
  const rpc = shared?.rpc ?? new FakeRpc();
  const store = shared?.store ?? new InMemoryIngestionStore();
  const state = shared?.state ?? new InMemoryPollerStateStore();
  const alerts: Harness["alerts"] = [];
  const warnings: Harness["warnings"] = [];
  const lags: number[] = [];
  const rollbacks: number[] = [];
  const overloaded = { value: false };
  const backfillRuns: Harness["backfillRuns"] = new Map();
  const poller = new EventPoller({
    rpc,
    store,
    state,
    contractId: CONTRACT_ID,
    pageLimit: 50,
    intervalMs: 1000,
    alert: async (key, severity, message) => {
      alerts.push({ key, severity, message });
      return true;
    },
    warn: (message, meta) => warnings.push({ message, meta }),
    chainHead: {
      observe: (lag) => lags.push(lag),
      recordRollback: (cursor) => rollbacks.push(cursor),
    },
    isOverloaded: () => overloaded.value,
    backfill: { getRun: (id) => backfillRuns.get(id) ?? null },
    sleep: async () => undefined,
    ...overrides,
  });
  return {
    rpc,
    store,
    state,
    alerts,
    warnings,
    lags,
    rollbacks,
    overloaded,
    backfillRuns,
    poller,
  };
}

function settled(
  rpc: FakeRpc,
  ledger: number,
  amount: bigint,
  opts = {}
): RpcContractEvent {
  return rpc.addEvent(
    ledger,
    "invoice_settled",
    {
      invoice_id: sc.bytes(INVOICE_ID),
      amount: sc.i128(amount),
      payer: sc.account(Buffer.alloc(32)),
      timestamp: sc.u64(BigInt(1_700_000_000)),
    },
    opts
  );
}

const keys = (store: InMemoryIngestionStore) =>
  store
    .getEvents()
    .map((e) => `${e.txHash}:${e.eventIndex}`)
    .sort();

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

describe("scValDecoder", () => {
  it("encodes strkeys (SEP-0023 vector)", () => {
    expect(encodeStrkey(6 << 3, Buffer.alloc(32))).toBe(
      "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
    );
    expect(CONTRACT_ID).toMatch(/^C[A-Z2-7]{55}$/);
  });

  it("decodes scalars", () => {
    expect(decodeScValBase64(b64(sc.bool(true)))).toBe(true);
    expect(decodeScValBase64(b64(sc.void()))).toBeNull();
    expect(decodeScValBase64(b64(sc.u32(4_000_000_000)))).toBe(4_000_000_000);
    expect(decodeScValBase64(b64(sc.i32(-7)))).toBe(-7);
    expect(decodeScValBase64(b64(sc.u64(BigInt(42))))).toBe(42);
    expect(decodeScValBase64(b64(sc.u64(BigInt("18446744073709551615"))))).toBe(
      "18446744073709551615"
    );
    expect(decodeScValBase64(b64(sc.i64(BigInt(-5))))).toBe(-5);
    expect(decodeScValBase64(b64(sc.str("héllo")))).toBe("héllo");
    expect(decodeScValBase64(b64(sc.sym("bid_placed")))).toBe("bid_placed");
    expect(decodeScValBase64(b64(sc.bytes(Buffer.from([1, 2, 255]))))).toBe(
      "0102ff"
    );
  });

  it("decodes 128-bit amounts as exact decimal strings", () => {
    const big = (BigInt(1) << BigInt(100)) + BigInt(12345);
    expect(decodeScValBase64(b64(sc.i128(big)))).toBe(big.toString());
    expect(decodeScValBase64(b64(sc.i128(BigInt(-1))))).toBe("-1");
    expect(decodeScValBase64(b64(sc.i128(-big)))).toBe((-big).toString());
    expect(decodeScValBase64(b64(sc.u128(big)))).toBe(big.toString());
  });

  it("decodes addresses, vectors and maps", () => {
    expect(decodeScValBase64(b64(sc.account(Buffer.alloc(32))))).toBe(
      "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
    );
    expect(decodeScValBase64(b64(sc.contract(Buffer.alloc(32, 7))))).toBe(
      CONTRACT_ID
    );
    expect(decodeScValBase64(b64(sc.vec([sc.u32(1), sc.sym("x")])))).toEqual([
      1,
      "x",
    ]);
    expect(
      decodeScValBase64(
        b64(
          fieldMap({
            invoice_id: sc.bytes(INVOICE_ID),
            amount: sc.i128(BigInt(500)),
          })
        )
      )
    ).toEqual({ invoice_id: INVOICE_ID.toString("hex"), amount: "500" });
  });

  it("rejects malformed input", () => {
    expect(() => decodeScValBase64("")).toThrow(ScValDecodeError);
    expect(() => decodeScValBase64(b64(sc.u32(1)).slice(0, 4))).toThrow(
      ScValDecodeError
    );
    expect(() =>
      decodeScValBase64(b64(Buffer.concat([sc.u32(1), u32be(0)])))
    ).toThrow(/Trailing bytes/);
    expect(() => decodeScValBase64(b64(i32be(99)))).toThrow(
      /Unsupported ScVal type/
    );
    expect(() =>
      decodeScValBase64(b64(Buffer.concat([i32be(13), u32be(1_000_000)])))
    ).toThrow(ScValDecodeError);
  });
});

describe("topic mapping", () => {
  it("keeps the topic list in sync with quicklendx-contracts/src/events/topics.rs", () => {
    const topicsRs = path.resolve(
      __dirname,
      "../../../quicklendx-contracts/src/events/topics.rs"
    );
    const source = fs.readFileSync(topicsRs, "utf8");
    const rust = [
      ...source.matchAll(/pub const TOPIC_[A-Z0-9_]+: &str = "([^"]+)";/g),
    ].map((m) => m[1]);
    expect(rust.length).toBeGreaterThan(0);
    expect([...KNOWN_CONTRACT_TOPICS].sort()).toEqual(
      [...new Set(rust)].sort()
    );
  });

  it("maps topics to the names EventProcessor and the projections expect", () => {
    expect(topicToEventType("invoice_settled")).toEqual({
      type: "InvoiceSettled",
      known: true,
    });
    expect(topicToEventType("payment_recorded").type).toBe("PaymentRecorded");
    expect(topicToEventType("dispute_created").type).toBe("DisputeCreated");
    expect(topicToEventType("dispute_resolved").type).toBe("DisputeResolved");
    expect(topicToEventType("bid_placed").type).toBe("BidPlaced");
    expect(topicToEventType("invoice_uploaded").type).toBe("InvoiceCreated");
    expect(topicToEventType("upg_sch").type).toBe("UpgradeScheduled");
    expect(topicToEventType("mystery_topic")).toEqual({
      type: "mystery_topic",
      known: false,
    });
  });

  it("derives a per-transaction event index from the RPC id", () => {
    expect(eventIndexFromId(`${toid(10, 1)}-0000000003`)).toBe(3);
    expect(eventIndexFromId(`${toid(10, 1, 2)}-0000000003`)).toBe(2_000_003);
    expect(() => eventIndexFromId("garbage")).toThrow(/Invalid RPC event id/);
  });

  it("converts an RPC event into an IndexedEvent with a decoded payload", () => {
    const rpc = new FakeRpc();
    const raw = settled(rpc, 12, BigInt("1000000000000000000000"));
    const warn = jest.fn();
    const event = toIndexedEvent(raw, warn);
    expect(event).toMatchObject({
      ledger: 12,
      txHash: raw.txHash,
      eventIndex: 0,
      type: "InvoiceSettled",
      payload: {
        invoice_id: INVOICE_ID.toString("hex"),
        amount: "1000000000000000000000",
        payer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        timestamp: 1_700_000_000,
      },
    });
    expect((event.payload._rpc as Record<string, unknown>).contractId).toBe(
      CONTRACT_ID
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps unknown and undecodable events with a warning instead of throwing", () => {
    const rpc = new FakeRpc();
    const unknown = rpc.addEvent(3, "brand_new_event", { x: sc.u32(1) });
    const broken = {
      ...rpc.addEvent(3, "bid_placed", { x: sc.u32(1) }),
      value: "AAAA",
    };
    const warn = jest.fn();
    expect(toIndexedEvent(unknown, warn).type).toBe("brand_new_event");
    expect(toIndexedEvent(broken, warn).type).toBe(UNDECODABLE_EVENT_TYPE);
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      "event_poller_unknown_topic",
      "event_poller_undecodable_event",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Poll loop
// ---------------------------------------------------------------------------

describe("EventPoller", () => {
  it("indexes contract events end to end and advances the checkpoint", async () => {
    const h = harness({ startLedger: 10 });
    settled(h.rpc, 10, BigInt(100));
    h.rpc.addEvent(11, "bid_placed", {
      invoice_id: sc.bytes(INVOICE_ID),
      amount: sc.i128(BigInt(5)),
    });
    settled(h.rpc, 11, BigInt(1), { contractId: OTHER_CONTRACT });
    settled(h.rpc, 12, BigInt(2), { successful: false });
    h.rpc.advanceTo(15);

    const result = await h.poller.pollOnce();

    expect(result).toMatchObject({
      status: "ok",
      cursor: 15,
      latestLedger: 15,
      eventsStored: 2,
    });
    expect(h.store.getEvents().map((e) => e.type)).toEqual([
      "InvoiceSettled",
      "BidPlaced",
    ]);
    expect(await h.state.getCheckpoint()).toEqual({
      ledger: 15,
      hash: "hash-15",
    });
    expect(h.lags).toEqual([0]);
    const getEvents = h.rpc.calls.find((c) => c.method === "getEvents")!
      .params as any;
    expect(getEvents.startLedger).toBe(10);
    expect(getEvents.filters).toEqual([
      { type: "contract", contractIds: [CONTRACT_ID] },
    ]);
    // getLatestLedger is sent without params.
    expect(h.rpc.calls[0]).toEqual({
      method: "getLatestLedger",
      params: undefined,
    });
  });

  it("starts at the chain head when nothing is indexed and no start ledger is set", async () => {
    const h = harness();
    settled(h.rpc, 5, BigInt(1));
    h.rpc.advanceTo(20);
    const result = await h.poller.pollOnce();
    expect(result.cursor).toBe(20);
    expect(h.store.getEvents()).toHaveLength(0);
  });

  it("is idle when the cursor is already at the chain head", async () => {
    const h = harness({ startLedger: 1 });
    h.rpc.advanceTo(3);
    await h.poller.pollOnce();
    const calls = h.rpc.calls.length;
    const result = await h.poller.pollOnce();
    expect(result.status).toBe("idle");
    // The checkpoint is the chain head, so its hash comes from getLatestLedger.
    expect(h.rpc.calls.slice(calls).map((c) => c.method)).toEqual([
      "getLatestLedger",
    ]);
  });

  it("paginates with the RPC cursor and never splits a ledger across checkpoints", async () => {
    const h = harness({ startLedger: 1, pageLimit: 3 });
    for (let i = 0; i < 7; i++) settled(h.rpc, 2, BigInt(i)); // one ledger larger than a page
    for (let i = 0; i < 4; i++) settled(h.rpc, 3 + i, BigInt(i));
    h.rpc.advanceTo(8);

    const commits: number[] = [];
    const commitBatch = h.store.commitBatch.bind(h.store);
    h.store.commitBatch = async (events, cursor, options) => {
      commits.push(cursor);
      // Every committed batch holds every event of every ledger it covers.
      const covered = new Set(events.map((e) => e.ledger));
      for (const ledger of covered) {
        const expected = h.rpc.events.filter((e) => e.ledger === ledger).length;
        expect(events.filter((e) => e.ledger === ledger)).toHaveLength(
          expected
        );
      }
      return commitBatch(events, cursor, options);
    };

    const result = await h.poller.pollOnce();

    expect(result.status).toBe("ok");
    expect(result.pages).toBeGreaterThan(3);
    expect(result.cursor).toBe(8);
    expect(h.store.getEvents()).toHaveLength(11);
    expect(commits).toEqual([...commits].sort((a, b) => a - b));
    const pagedCalls = h.rpc.calls
      .filter((c) => c.method === "getEvents")
      .slice(1);
    for (const call of pagedCalls) {
      expect((call.params as any).startLedger).toBeUndefined();
      expect((call.params as any).pagination.cursor).toEqual(
        expect.any(String)
      );
    }
  });

  it("stores re-delivered events once and resumes after a restart without gaps", async () => {
    const shared = {
      rpc: new FakeRpc(),
      store: new InMemoryIngestionStore(),
      state: new InMemoryPollerStateStore(),
    };
    const first = harness({ startLedger: 1, pageLimit: 2 }, shared);
    shared.rpc.redeliverOverlap = true; // each page repeats the previous page's last event
    for (let l = 1; l <= 5; l++) settled(shared.rpc, l, BigInt(l));
    shared.rpc.advanceTo(5);

    await first.poller.pollOnce();
    expect(keys(shared.store)).toEqual(
      shared.rpc.events.map((e) => `${e.txHash}:0`).sort()
    );

    // "Restart": a new poller on the same store and state.
    for (let l = 6; l <= 8; l++) settled(shared.rpc, l, BigInt(l));
    shared.rpc.advanceTo(9);
    const second = harness({ startLedger: 1, pageLimit: 2 }, shared);
    const result = await second.poller.pollOnce();

    expect(result.cursor).toBe(9);
    expect(shared.store.getEvents()).toHaveLength(8);
    expect(new Set(keys(shared.store)).size).toBe(8);
    const resumed = shared.rpc.calls
      .filter((c) => c.method === "getEvents")
      .pop();
    expect(resumed).toBeDefined();
    const firstResumedCall = shared.rpc.calls
      .filter(
        (c) =>
          c.method === "getEvents" &&
          (c.params as any).startLedger !== undefined
      )
      .pop()!;
    expect((firstResumedCall.params as any).startLedger).toBe(6);
  });

  it("rolls back and re-ingests when the checkpoint ledger hash changes (reorg)", async () => {
    const h = harness({ startLedger: 1, reorgDepth: 3 });
    for (let l = 1; l <= 10; l++) settled(h.rpc, l, BigInt(l));
    h.rpc.advanceTo(10);
    await h.poller.pollOnce();
    expect(await h.state.getCheckpoint()).toEqual({
      ledger: 10,
      hash: "hash-10",
    });

    // Ledgers 9-10 are replaced by a different canonical chain.
    const orphaned = h.rpc.events
      .filter((e) => e.ledger >= 9)
      .map((e) => e.txHash);
    h.rpc.events = h.rpc.events.filter((e) => e.ledger < 9);
    h.rpc.hashes.set(9, "fork-9");
    h.rpc.hashes.set(10, "fork-10");
    const replacement = settled(h.rpc, 10, BigInt(999));
    h.rpc.advanceTo(11);

    const result = await h.poller.pollOnce();

    expect(result.reorg).toEqual({ from: 10, to: 7 });
    expect(h.rollbacks).toEqual([7]);
    expect(result.cursor).toBe(11);
    const txs = h.store.getEvents().map((e) => e.txHash);
    for (const tx of orphaned) expect(txs).not.toContain(tx);
    expect(txs).toContain(replacement.txHash);
    expect(h.store.getEvents()).toHaveLength(9);
    expect(h.alerts.map((a) => a.key)).toEqual(["event-poller:reorg"]);
    expect(await h.state.getCheckpoint()).toEqual({
      ledger: 11,
      hash: "hash-11",
    });
  });

  it("does not report a reorg when the node cannot vouch for the checkpoint hash", async () => {
    const h = harness({ startLedger: 1 });
    settled(h.rpc, 2, BigInt(1));
    h.rpc.advanceTo(4);
    await h.poller.pollOnce();
    h.rpc.oldest = 10; // checkpoint ledger has left the node's window
    h.rpc.advanceTo(12);
    const result = await h.poller.pollOnce();
    // The next ledger is outside the window too, which is a retention gap,
    // not a reorg.
    expect(result.reorg).toBeNull();
    expect(result.status).toBe("retention_gap");
  });

  it("raises an alert on a retention gap instead of skipping ledgers", async () => {
    const h = harness({ startLedger: 1 });
    settled(h.rpc, 3, BigInt(1));
    h.rpc.advanceTo(5);
    await h.poller.pollOnce();
    expect(await h.store.getCursor()).toBe(5);

    h.rpc.oldest = 100;
    h.rpc.advanceTo(200);
    const result = await h.poller.pollOnce();

    expect(result.status).toBe("retention_gap");
    expect(await h.store.getCursor()).toBe(5);
    expect(await h.state.getRetentionGap()).toMatchObject({
      fromLedger: 6,
      oldestAvailableLedger: 100,
    });
    expect(h.alerts).toEqual([
      expect.objectContaining({
        key: "event-poller:retention-gap",
        severity: "HIGH",
      }),
    ]);

    // While the gap is pending the poller stays halted and makes no RPC calls.
    const calls = h.rpc.calls.length;
    expect((await h.poller.pollOnce()).status).toBe("retention_gap");
    expect(h.rpc.calls.length).toBe(calls);
    expect(await h.store.getCursor()).toBe(5);
  });

  it("detects a gap reported through oldestLedger as well as through RPC errors", async () => {
    const h = harness({ startLedger: 50 });
    h.rpc.advanceTo(80);
    const original = h.rpc.call.bind(h.rpc);
    h.rpc.call = (async (method: string, params?: unknown) => {
      const res: any = await original(method, params);
      if (method === "getEvents") res.oldestLedger = 60;
      return res;
    }) as FakeRpc["call"];
    const result = await h.poller.pollOnce();
    expect(result.status).toBe("retention_gap");
    expect(await h.state.getRetentionGap()).toMatchObject({
      fromLedger: 50,
      oldestAvailableLedger: 60,
    });
    expect(await h.store.getCursor()).toBeNull();
  });

  it("only resumes after a completed backfill that covers the gap", async () => {
    const h = harness({ startLedger: 1 });
    h.rpc.advanceTo(5);
    await h.poller.pollOnce();
    h.rpc.oldest = 100;
    h.rpc.advanceTo(120);
    await h.poller.pollOnce();

    await expect(h.poller.resolveRetentionGap("missing")).rejects.toThrow(
      /not found/
    );
    h.backfillRuns.set("dry", {
      id: "dry",
      startLedger: 6,
      endLedger: 99,
      dryRun: true,
      status: "completed",
    });
    await expect(h.poller.resolveRetentionGap("dry")).rejects.toThrow(
      /dry run/
    );
    h.backfillRuns.set("running", {
      id: "running",
      startLedger: 6,
      endLedger: 99,
      dryRun: false,
      status: "running",
    });
    await expect(h.poller.resolveRetentionGap("running")).rejects.toThrow(
      /not completed/
    );
    h.backfillRuns.set("short", {
      id: "short",
      startLedger: 6,
      endLedger: 50,
      dryRun: false,
      status: "completed",
    });
    await expect(h.poller.resolveRetentionGap("short")).rejects.toThrow(
      /gap needs 6-99/
    );

    h.backfillRuns.set("ok", {
      id: "ok",
      startLedger: 1,
      endLedger: 99,
      dryRun: false,
      status: "completed",
    });
    await expect(h.poller.resolveRetentionGap("ok")).resolves.toEqual({
      cursor: 99,
    });
    expect(await h.state.getRetentionGap()).toBeNull();

    settled(h.rpc, 110, BigInt(1));
    const result = await h.poller.pollOnce();
    expect(result.status).toBe("ok");
    expect(result.cursor).toBe(120);
    expect(h.store.getEvents()).toHaveLength(1);
    await expect(h.poller.resolveRetentionGap("ok")).rejects.toThrow(
      /No retention gap/
    );
  });

  it("survives an RPC outage without moving the cursor and alerts on a sustained one", async () => {
    const h = harness({ startLedger: 1, outageAlertThreshold: 3 });
    settled(h.rpc, 2, BigInt(1));
    h.rpc.advanceTo(3);
    await h.poller.pollOnce();

    settled(h.rpc, 4, BigInt(2));
    h.rpc.failuresLeft = 4;
    for (let i = 1; i <= 4; i++) {
      const result = await h.poller.pollOnce();
      expect(result.status).toBe("error");
      expect(result.cursor).toBe(3);
      expect(h.poller.failureStreak).toBe(i);
    }
    expect(h.alerts.map((a) => a.key)).toEqual(["event-poller:rpc-outage"]);

    const recovered = await h.poller.pollOnce();
    expect(recovered).toMatchObject({
      status: "ok",
      cursor: 4,
      eventsStored: 1,
    });
    expect(h.poller.failureStreak).toBe(0);
  });

  it("does not stop the batch on unknown topics; they reach the store with a warning", async () => {
    const h = harness({ startLedger: 1 });
    h.rpc.addEvent(2, "brand_new_event", { x: sc.u32(1) });
    settled(h.rpc, 2, BigInt(1));
    h.rpc.addEvent(3, [sc.u32(5)], sc.void()); // first topic is not a symbol
    h.rpc.advanceTo(3);
    const result = await h.poller.pollOnce();
    expect(result.eventsStored).toBe(3);
    expect(
      h.store
        .getEvents()
        .map((e) => e.type)
        .sort()
    ).toEqual(
      ["InvoiceSettled", UNDECODABLE_EVENT_TYPE, "brand_new_event"].sort()
    );
    expect(h.warnings.map((w) => w.message)).toEqual([
      "event_poller_unknown_topic",
      "event_poller_unknown_topic",
    ]);
  });

  it("backs off while the API is shedding load", async () => {
    const h = harness({ startLedger: 1 });
    h.rpc.advanceTo(3);
    h.overloaded.value = true;
    expect((await h.poller.pollOnce()).status).toBe("backpressure");
    expect(h.rpc.calls).toHaveLength(0);
    h.overloaded.value = false;
    expect((await h.poller.pollOnce()).status).toBe("ok");
  });

  it("reports lag behind the chain head to the lag monitor", async () => {
    const h = harness({ startLedger: 1, pageLimit: 1, maxPagesPerPoll: 1 });
    for (let l = 1; l <= 6; l++) settled(h.rpc, l, BigInt(l));
    h.rpc.advanceTo(10);
    const result = await h.poller.pollOnce();
    expect(result.cursor).toBeLessThan(10);
    expect(h.lags.at(-1)).toBe(10 - (result.cursor as number));
  });

  it("shares an in-flight poll and stops cleanly", async () => {
    const h = harness({ startLedger: 1 });
    h.rpc.advanceTo(2);
    const [a, b] = await Promise.all([
      h.poller.pollOnce(),
      h.poller.pollOnce(),
    ]);
    expect(a).toBe(b);
    expect(
      h.rpc.calls.filter((c) => c.method === "getLatestLedger")
    ).toHaveLength(1);

    await h.poller.stop();
    expect((await h.poller.pollOnce()).status).toBe("stopped");
  });

  it("runFor polls until its deadline and honours stop()", async () => {
    let now = 0;
    const h = harness({
      startLedger: 1,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    });
    h.rpc.advanceTo(2);
    await h.poller.runFor(5_000);
    const polls = h.rpc.calls.filter(
      (c) => c.method === "getLatestLedger"
    ).length;
    expect(polls).toBe(5); // intervalMs = 1000

    const stopping = harness({
      startLedger: 1,
      sleep: async () => void (await stopping.poller.stop()),
    });
    stopping.rpc.advanceTo(2);
    await stopping.poller.runFor(60_000);
    expect(
      stopping.rpc.calls.filter((c) => c.method === "getLatestLedger")
    ).toHaveLength(1);
  });

  it("classifies retention-window RPC errors", () => {
    const gap = parseRetentionGapError(
      new Error(
        "RPC Protocol Error: startLedger must be between the oldest ledger: 1234 and the latest ledger: 9999 for this rpc instance. (code: -32600)"
      )
    );
    expect(gap?.oldestAvailableLedger).toBe(1234);
    expect(parseRetentionGapError(new Error("RPC HTTP Error: 503"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Scheduler lease, config and wiring
// ---------------------------------------------------------------------------

describe("event poller wiring", () => {
  it("lets only one instance hold the event-poller lease", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "event-poller-lease-"));
    const file = path.join(dir, "lease.db");
    const minute = Date.UTC(2026, 0, 1, 12, 0, 0);
    const dbA = new Database(file);
    const dbB = new Database(file);
    try {
      const a = new Scheduler({
        db: dbA,
        workerId: "a",
        now: () => minute + 1_000,
      });
      const b = new Scheduler({
        db: dbB,
        workerId: "b",
        now: () => minute + 2_000,
      });
      expect(a.tryAcquireLease(EVENT_POLLER_JOB, "* * * * *")).toBe(true);
      expect(b.tryAcquireLease(EVENT_POLLER_JOB, "* * * * *")).toBe(false);
    } finally {
      dbA.close();
      dbB.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates the poller configuration", () => {
    expect(load({ NODE_ENV: "test" }).EVENT_POLL_ENABLED).toBe(false);
    expect(() =>
      load({ NODE_ENV: "test", EVENT_POLL_ENABLED: "true" })
    ).toThrow(/CONTRACT_ID/);
    expect(() =>
      load({ NODE_ENV: "test", CONTRACT_ID: "not-a-contract" })
    ).toThrow(/CONTRACT_ID/);
    expect(() =>
      load({ NODE_ENV: "test", EVENT_POLL_PAGE_LIMIT: "0" })
    ).toThrow(/EVENT_POLL_PAGE_LIMIT/);
    const cfg = load({
      NODE_ENV: "test",
      EVENT_POLL_ENABLED: "true",
      CONTRACT_ID,
      EVENT_POLL_INTERVAL_MS: "2000",
      EVENT_POLL_PAGE_LIMIT: "500",
    });
    expect(cfg).toMatchObject({
      EVENT_POLL_ENABLED: true,
      CONTRACT_ID,
      EVENT_POLL_INTERVAL_MS: 2000,
      EVENT_POLL_PAGE_LIMIT: 500,
    });
  });

  it("does not start when EVENT_POLL_ENABLED is false", async () => {
    await expect(startEventPoller()).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// End to end on SQLite: raw store, indexer_state cursor and checkpoint
// ---------------------------------------------------------------------------

describe("event poller on SQLite", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "event-poller-sqlite-"));
  const dbPath = path.join(dir, "indexer.db");
  const previousDbPath = process.env.DATABASE_PATH;
  type Modules = {
    database: typeof import("../lib/database");
    ingestion: typeof import("../services/ingestion");
    poller: typeof import("../services/eventPoller");
  };
  let m: Modules;

  beforeAll(async () => {
    // config.ts reads DATABASE_PATH at import time, so load a fresh module
    // graph pointed at a private database file.
    process.env.DATABASE_PATH = dbPath;
    jest.resetModules();
    m = {
      database: await import("../lib/database"),
      ingestion: await import("../services/ingestion"),
      poller: await import("../services/eventPoller"),
    };
    m.database.getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS indexer_state (
        key TEXT PRIMARY KEY,
        value_text TEXT,
        value_number REAL,
        value_json TEXT,
        updated_at TEXT NOT NULL,
        updated_by TEXT
      )
    `);
  });

  afterAll(() => {
    m?.database.closeDatabase();
    if (previousDbPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDbPath;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function sqlitePoller(rpc: FakeRpc) {
    return new m.poller.EventPoller({
      rpc,
      store: new m.ingestion.SqliteIngestionStore(),
      state: new m.poller.SqlitePollerStateStore(),
      contractId: CONTRACT_ID,
      pageLimit: 2,
      startLedger: 1,
      alert: async () => true,
      warn: () => undefined,
      sleep: async () => undefined,
    });
  }

  it("indexes events, persists the checkpoint and resumes after a restart", async () => {
    const rpc = new FakeRpc();
    settled(rpc, 2, BigInt(10), { txHash: "e2e-a" });
    rpc.addEvent(
      3,
      "bid_placed",
      { invoice_id: sc.bytes(INVOICE_ID), amount: sc.i128(BigInt(4)) },
      { txHash: "e2e-b" }
    );
    rpc.addEvent(3, "brand_new_event", { x: sc.u32(1) }, { txHash: "e2e-c" });
    rpc.advanceTo(4);

    const first = await sqlitePoller(rpc).pollOnce();
    expect(first).toMatchObject({ status: "ok", cursor: 4, eventsStored: 3 });

    const db = m.database.getDatabase();
    const rows = () =>
      db
        .prepare(
          "SELECT tx_hash, type FROM raw_events ORDER BY ledger, tx_hash"
        )
        .all() as Array<{
        tx_hash: string;
        type: string;
      }>;
    expect(rows()).toEqual([
      { tx_hash: "e2e-a", type: "InvoiceSettled" },
      { tx_hash: "e2e-b", type: "BidPlaced" },
      { tx_hash: "e2e-c", type: "brand_new_event" },
    ]);
    const state = (key: string) =>
      db
        .prepare(
          "SELECT value_number, value_json FROM indexer_state WHERE key = ?"
        )
        .get(key) as
        { value_number: number | null; value_json: string | null } | undefined;
    expect(state("ingestion_cursor")?.value_number).toBe(4);
    expect(JSON.parse(state("event_poller_checkpoint")!.value_json!)).toEqual({
      ledger: 4,
      hash: "hash-4",
    });

    // Restart with a new poller instance: resumes from ledger 5, no duplicates.
    settled(rpc, 5, BigInt(11), { txHash: "e2e-d" });
    rpc.advanceTo(6);
    const second = await sqlitePoller(rpc).pollOnce();
    expect(second).toMatchObject({ status: "ok", cursor: 6, eventsStored: 1 });
    expect(rows().map((r) => r.tx_hash)).toEqual([
      "e2e-a",
      "e2e-b",
      "e2e-c",
      "e2e-d",
    ]);
  });

  it("persists a retention gap across restarts", async () => {
    const rpc = new FakeRpc();
    rpc.advanceTo(7);
    rpc.oldest = 50;
    rpc.advanceTo(60);
    expect((await sqlitePoller(rpc).pollOnce()).status).toBe("retention_gap");
    const restarted = sqlitePoller(rpc);
    const calls = rpc.calls.length;
    expect((await restarted.pollOnce()).status).toBe("retention_gap");
    expect(rpc.calls.length).toBe(calls);
  });
});
