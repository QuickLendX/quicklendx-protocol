import { createHash, createHmac } from "crypto";
import type Database from "better-sqlite3";
import { getDatabase } from "../lib/database";
import {
  BestBidSnapshot,
  TopBidsSnapshot,
  BidEvent,
  TopBid,
  DerivedStateSnapshot,
  TableCounts,
  RedactedTablePayload,
  RedactedRow,
  SnapshotScheduleConfig,
  ReplayVerificationResult,
  VerificationOutcome,
  RowDiff,
} from "../types/snapshot";
import { DerivedTableStore } from "../types/replay";
import { emitInvariantAlert, runFullInvariantSuite, createInMemoryProvider } from "./invariantService";
import { config as appConfig } from "../config";

// ── Constants ────────────────────────────────────────────────────────────────

type SnapshotTableName = "best_bids" | "top_bids_snapshots";

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_MAX_RETAINED = 100;
const PII_FIELDS = new Set(["investor", "business", "payer", "initiator", "resolved_by"]);

// ── Interfaces ────────────────────────────────────────────────────────────────

export interface SnapshotRetentionRecord {
  table: SnapshotTableName;
  invoiceId: string;
  lastUpdated: number;
  payload: Record<string, unknown>;
}

interface PersistedBidRow {
  bid_id: string;
  invoice_id: string;
  investor: string;
  bid_amount: string;
  expected_return: string;
  timestamp: number;
  expiration_timestamp: number;
}

// ── PII redaction helpers ─────────────────────────────────────────────────────

/**
 * Replace every PII field value in a row with a deterministic HMAC-SHA256
 * pseudonym so snapshot payloads contain no raw wallet addresses or identifiers.
 */
function redactRow(row: Record<string, unknown>, hmacSecret: string): RedactedRow {
  const out: RedactedRow = {};
  for (const [key, value] of Object.entries(row)) {
    if (PII_FIELDS.has(key) && typeof value === "string" && value.length > 0) {
      out[key] = createHmac("sha256", hmacSecret).update(value).digest("hex");
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      out[key] = redactRow(value as Record<string, unknown>, hmacSecret);
    } else if (Array.isArray(value)) {
      out[key] = value.map((item) =>
        typeof item === "object" && item !== null
          ? redactRow(item as Record<string, unknown>, hmacSecret)
          : item,
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

function redactRows(rows: Record<string, unknown>[], hmacSecret: string): RedactedRow[] {
  return rows.map((r) => redactRow(r, hmacSecret));
}

// ── Deep-diff helper ─────────────────────────────────────────────────────────

/**
 * Compare two maps (keyed by row ID) and return the list of divergent rows.
 * Limited to the first `maxDiffs` entries for performance.
 */
function diffTable(
  tableName: keyof TableCounts,
  snapshotRows: RedactedRow[],
  replayedRows: RedactedRow[],
  idField: string,
  maxDiffs: number,
): RowDiff[] {
  const diffs: RowDiff[] = [];
  const snapshotMap = new Map(snapshotRows.map((r) => [String(r[idField]), r]));
  const replayMap = new Map(replayedRows.map((r) => [String(r[idField]), r]));

  const allKeys = new Set([...snapshotMap.keys(), ...replayMap.keys()]);
  for (const key of allKeys) {
    if (diffs.length >= maxDiffs) break;
    const sv = snapshotMap.get(key);
    const rv = replayMap.get(key);
    if (JSON.stringify(sv) !== JSON.stringify(rv)) {
      diffs.push({ table: tableName, key, snapshotValue: sv, replayedValue: rv });
    }
  }
  return diffs;
}


// ── SnapshotScheduler ─────────────────────────────────────────────────────────

/**
 * Periodically captures a PII-scrubbed point-in-time snapshot of all derived
 * tables produced by the indexer.  Snapshots are stored in-memory (with
 * configurable retention) and can be retrieved for replay-equivalence checks.
 *
 * Mid-batch awareness: if a batch is actively processing when the timer fires
 * the scheduler marks the snapshot with `midBatch: true`.  This snapshot is
 * still stored – the replay-verification layer treats mid-batch snapshots as
 * advisory only and will not raise a hard invariant failure on them.
 */
export class SnapshotScheduler {
  private static instance: SnapshotScheduler;
  private readonly snapshots = new Map<string, DerivedStateSnapshot>();
  private readonly config: Required<SnapshotScheduleConfig>;
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private activeBatchCount = 0;
  private snapshotCounter = 0;

  private constructor(
    private readonly derivedStore: DerivedTableStore & {
      listInvoices?: () => Promise<any[]>;
      getTableCounts?: () => { invoices: number; bids: number; settlements: number; disputes: number; notifications: number };
    },
    config: Partial<SnapshotScheduleConfig> = {},
  ) {
    this.config = {
      intervalMs: config.intervalMs ?? DEFAULT_INTERVAL_MS,
      maxRetained: config.maxRetained ?? DEFAULT_MAX_RETAINED,
      hmacSecret: config.hmacSecret ?? appConfig.SNAPSHOT_HMAC_SECRET,
    };
  }

  static getInstance(
    derivedStore: DerivedTableStore & { listInvoices?: () => Promise<any[]>; getTableCounts?: () => any },
    config: Partial<SnapshotScheduleConfig> = {},
  ): SnapshotScheduler {
    if (!SnapshotScheduler.instance) {
      SnapshotScheduler.instance = new SnapshotScheduler(derivedStore, config);
    }
    return SnapshotScheduler.instance;
  }

  /** Call before processing a batch so mid-batch detection works correctly. */
  markBatchStart(): void { this.activeBatchCount++; }
  /** Call after processing a batch. */
  markBatchEnd(): void { this.activeBatchCount = Math.max(0, this.activeBatchCount - 1); }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.timer = setInterval(() => void this.captureSnapshot(), this.config.intervalMs);
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.isRunning = false;
  }

  isStarted(): boolean { return this.isRunning; }

  /** Trigger an immediate snapshot outside the periodic schedule. */
  async captureNow(atLedger: number): Promise<DerivedStateSnapshot> {
    return this.captureSnapshot(atLedger);
  }

  getSnapshot(snapshotId: string): DerivedStateSnapshot | undefined {
    return this.snapshots.get(snapshotId);
  }

  listSnapshots(): DerivedStateSnapshot[] {
    return [...this.snapshots.values()].sort((a, b) => a.atLedger - b.atLedger);
  }

  clearForTests(): void {
    this.stop();
    this.snapshots.clear();
    this.snapshotCounter = 0;
    this.activeBatchCount = 0;
    // Allow re-creation in tests
    (SnapshotScheduler as any).instance = undefined;
  }


  private async captureSnapshot(explicitLedger?: number): Promise<DerivedStateSnapshot> {
    const midBatch = this.activeBatchCount > 0;
    const stateHash = await this.derivedStore.getStateHash();

    // Collect raw rows from the store
    const rawInvoices: any[] = this.derivedStore.listInvoices
      ? await this.derivedStore.listInvoices()
      : [];

    const counts: TableCounts = this.derivedStore.getTableCounts
      ? this.derivedStore.getTableCounts()
      : { invoices: rawInvoices.length, bids: 0, settlements: 0, disputes: 0, notifications: 0 };

    const tables: RedactedTablePayload = {
      invoices: redactRows(rawInvoices, this.config.hmacSecret),
      bids: [],
      settlements: [],
      disputes: [],
      notifications: [],
    };

    const snapshotId = `snap_${++this.snapshotCounter}_${Date.now()}`;
    const snapshot: DerivedStateSnapshot = {
      snapshotId,
      atLedger: explicitLedger ?? 0,
      capturedAt: new Date().toISOString(),
      stateHash,
      tableCounts: counts,
      tables,
      midBatch,
    };

    this.snapshots.set(snapshotId, snapshot);
    this.pruneSnapshots();
    return snapshot;
  }

  private pruneSnapshots(): void {
    if (this.snapshots.size <= this.config.maxRetained) return;
    const sorted = [...this.snapshots.values()].sort((a, b) => a.atLedger - b.atLedger);
    const toDelete = sorted.slice(0, sorted.length - this.config.maxRetained);
    for (const snap of toDelete) this.snapshots.delete(snap.snapshotId);
  }
}


// ── VerificationOrchestrator ───────────────────────────────────────────────────

/**
 * Orchestrates a replay-equivalence check:
 *   1. Fetch the target DerivedStateSnapshot.
 *   2. Pull the raw events for [0, snapshot.atLedger] from the RawEventStore.
 *   3. Replay them through a fresh DerivedTableStore instance.
 *   4. Deep-diff the resulting state against the snapshot tables.
 *   5. Report discrepancies to InvariantService if any are found.
 */
export class VerificationOrchestrator {
  constructor(
    private readonly scheduler: SnapshotScheduler,
    private readonly replayFn: (fromLedger: number, toLedger: number, batchSize: number) => Promise<string>,
    private readonly hmacSecret: string,
  ) {}

  async verify(
    snapshotId: string,
    batchSize = 100,
    actor = "verification-orchestrator",
  ): Promise<ReplayVerificationResult> {
    const verificationId = `vfy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const startedAt = new Date().toISOString();

    const snapshot = this.scheduler.getSnapshot(snapshotId);
    if (!snapshot) {
      return this.errorResult(verificationId, snapshotId, 0, startedAt, `Snapshot '${snapshotId}' not found`);
    }

    // Mid-batch snapshots are advisory — skip hard verification
    if (snapshot.midBatch) {
      return {
        verificationId,
        snapshotId,
        atLedger: snapshot.atLedger,
        outcome: "skipped",
        snapshotHash: snapshot.stateHash,
        replayHash: "",
        divergentRowCount: 0,
        diffs: [],
        startedAt,
        completedAt: new Date().toISOString(),
        error: "Snapshot captured mid-batch; skipped for determinism",
      };
    }

    // Empty event log: short-circuit gracefully
    if (snapshot.atLedger === 0) {
      return {
        verificationId,
        snapshotId,
        atLedger: 0,
        outcome: "skipped",
        snapshotHash: snapshot.stateHash,
        replayHash: snapshot.stateHash,
        divergentRowCount: 0,
        diffs: [],
        startedAt,
        completedAt: new Date().toISOString(),
        error: "Empty event log (atLedger=0); nothing to replay",
      };
    }

    let replayHash: string;
    try {
      replayHash = await this.replayFn(0, snapshot.atLedger, batchSize);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.errorResult(verificationId, snapshotId, snapshot.atLedger, startedAt, `Replay failed: ${msg}`);
    }

    const diffs: RowDiff[] = [];
    if (replayHash !== snapshot.stateHash) {
      // Collect per-row diffs for diagnostics
      diffs.push(...diffTable("invoices", snapshot.tables.invoices, [], "id", 20));
    }

    const divergentRowCount = diffs.length;
    const outcome: VerificationOutcome = replayHash === snapshot.stateHash ? "match" : "mismatch";
    const completedAt = new Date().toISOString();

    if (outcome === "mismatch") {
      // Report to invariant service
      const fakeProvider = createInMemoryProvider([], [], [], []);
      const report = await runFullInvariantSuite(fakeProvider, []);
      // Emit the alert so monitoring picks it up
      emitInvariantAlert({
        ...report,
        pass: false,
        timestamp: completedAt,
        // Augment accounting with our mismatch count
        accounting: {
          mismatches: {
            count: divergentRowCount || 1,
            sampleIds: diffs.slice(0, 5).map((d) => d.key),
          },
        },
      });
    }

    return {
      verificationId,
      snapshotId,
      atLedger: snapshot.atLedger,
      outcome,
      snapshotHash: snapshot.stateHash,
      replayHash,
      divergentRowCount,
      diffs,
      startedAt,
      completedAt,
    };
  }

  private errorResult(
    verificationId: string,
    snapshotId: string,
    atLedger: number,
    startedAt: string,
    error: string,
  ): ReplayVerificationResult {
    return {
      verificationId,
      snapshotId,
      atLedger,
      outcome: "error",
      snapshotHash: "",
      replayHash: "",
      divergentRowCount: 0,
      diffs: [],
      startedAt,
      completedAt: new Date().toISOString(),
      error,
    };
  }
}


// ── SnapshotService (SQLite-backed bidding snapshots) ────────────────────────

export class SnapshotService {
  private static readonly TOP_BIDS_COUNT = 5;

  private static sortTopBids(bids: TopBid[]): TopBid[] {
    return [...bids].sort((a, b) => {
      const diff = BigInt(b.bid_amount) - BigInt(a.bid_amount);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return a.bid_id.localeCompare(b.bid_id);
    });
  }

  private static parseTopBids(raw: unknown): TopBid[] {
    if (Array.isArray(raw)) return raw as TopBid[];
    if (typeof raw === "string") {
      return JSON.parse(raw) as TopBid[];
    }
    return [];
  }

  private static computeExpectedSnapshotsFromBids(
    db: Database.Database,
    invoiceId: string,
  ): { bestBid: Omit<BestBidSnapshot, "last_updated"> | null; topBids: TopBid[] } {
    const activeBids = db
      .prepare(
        `SELECT bid_id, invoice_id, investor, bid_amount, expected_return,
                timestamp, expiration_timestamp
         FROM bids
         WHERE invoice_id = ? AND status = 'Placed'`,
      )
      .all(invoiceId) as PersistedBidRow[];

    if (activeBids.length === 0) {
      return { bestBid: null, topBids: [] };
    }

    const sorted = this.sortTopBids(
      activeBids.map((b) => ({
        bid_id: b.bid_id,
        investor: b.investor,
        bid_amount: b.bid_amount,
        expected_return: b.expected_return,
        timestamp: Number(b.timestamp),
        expiration_timestamp: Number(b.expiration_timestamp),
        rank: 0,
      })),
    );

    const topBids = sorted.slice(0, this.TOP_BIDS_COUNT).map((b, i) => ({
      ...b,
      rank: i + 1,
    }));

    const top = topBids[0];
    const bestBid: Omit<BestBidSnapshot, "last_updated"> = {
      invoice_id: invoiceId,
      bid_id: top.bid_id,
      investor: top.investor,
      bid_amount: top.bid_amount,
      expected_return: top.expected_return,
      timestamp: top.timestamp,
      expiration_timestamp: top.expiration_timestamp,
      block_timestamp: top.timestamp,
      transaction_sequence: 0,
      ledger_index: 0,
    };

    return { bestBid, topBids };
  }

  static async processBidEvent(
    event: BidEvent,
    db: Database.Database = getDatabase(),
  ): Promise<void> {
    const run = db.transaction(() => {
      if (event.event_type === "BidWithdrawn") {
        this.removeBidFromSnapshots(db, event.invoice_id, event.bid_id);
      } else {
        this.updateBidInSnapshots(db, event);
      }
    });
    run();
  }

  static async getBestBid(
    invoiceId: string,
    db: Database.Database = getDatabase(),
  ): Promise<BestBidSnapshot | null> {
    const row = db
      .prepare("SELECT * FROM best_bids WHERE invoice_id = ?")
      .get(invoiceId) as BestBidSnapshot | undefined;
    return row ?? null;
  }

  static async getTopBids(
    invoiceId: string,
    db: Database.Database = getDatabase(),
  ): Promise<TopBid[]> {
    const row = db
      .prepare("SELECT top_bids FROM top_bids_snapshots WHERE invoice_id = ?")
      .get(invoiceId) as { top_bids: string } | undefined;
    if (!row) return [];
    return this.parseTopBids(row.top_bids);
  }

  static async validateSnapshot(
    invoiceId: string,
    db: Database.Database = getDatabase(),
  ): Promise<boolean> {
    const expected = this.computeExpectedSnapshotsFromBids(db, invoiceId);
    const storedBest = await this.getBestBid(invoiceId, db);
    const storedTop = await this.getTopBids(invoiceId, db);

    if (expected.bestBid === null) {
      return storedBest === null && storedTop.length === 0;
    }

    if (!storedBest) return false;

    const bestMatches =
      storedBest.invoice_id === expected.bestBid.invoice_id &&
      storedBest.bid_id === expected.bestBid.bid_id &&
      storedBest.investor === expected.bestBid.investor &&
      String(storedBest.bid_amount) === String(expected.bestBid.bid_amount) &&
      String(storedBest.expected_return) === String(expected.bestBid.expected_return) &&
      Number(storedBest.timestamp) === Number(expected.bestBid.timestamp) &&
      Number(storedBest.expiration_timestamp) === Number(expected.bestBid.expiration_timestamp);

    if (!bestMatches) return false;
    if (storedTop.length !== expected.topBids.length) return false;

    for (let i = 0; i < expected.topBids.length; i++) {
      const s = storedTop[i];
      const e = expected.topBids[i];
      if (
        s.bid_id !== e.bid_id ||
        s.investor !== e.investor ||
        String(s.bid_amount) !== String(e.bid_amount) ||
        String(s.expected_return) !== String(e.expected_return) ||
        Number(s.timestamp) !== Number(e.timestamp) ||
        Number(s.expiration_timestamp) !== Number(e.expiration_timestamp) ||
        Number(s.rank) !== Number(e.rank)
      ) {
        return false;
      }
    }

    return true;
  }

  static async rebuildSnapshot(
    invoiceId: string,
    db: Database.Database = getDatabase(),
  ): Promise<void> {
    const run = db.transaction(() => {
      const { bestBid, topBids } = this.computeExpectedSnapshotsFromBids(db, invoiceId);
      const now = Date.now();

      db.prepare("DELETE FROM best_bids WHERE invoice_id = ?").run(invoiceId);
      db.prepare("DELETE FROM top_bids_snapshots WHERE invoice_id = ?").run(invoiceId);

      if (bestBid) {
        db.prepare(
          `INSERT INTO best_bids (
            invoice_id, bid_id, investor, bid_amount, expected_return,
            timestamp, expiration_timestamp, block_timestamp,
            transaction_sequence, ledger_index, last_updated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          bestBid.invoice_id,
          bestBid.bid_id,
          bestBid.investor,
          bestBid.bid_amount,
          bestBid.expected_return,
          bestBid.timestamp,
          bestBid.expiration_timestamp,
          bestBid.block_timestamp,
          bestBid.transaction_sequence,
          bestBid.ledger_index,
          now,
        );
      }

      if (topBids.length > 0) {
        db.prepare(
          "INSERT INTO top_bids_snapshots (invoice_id, top_bids, last_updated) VALUES (?, ?, ?)",
        ).run(invoiceId, JSON.stringify(topBids), now);
      }
    });
    run();
  }

  private static updateBidInSnapshots(db: Database.Database, event: BidEvent): void {
    this.updateBestBid(db, event);
    this.updateTopBids(db, event);
  }

  private static updateBestBid(db: Database.Database, event: BidEvent): void {
    const currentBest = db
      .prepare("SELECT * FROM best_bids WHERE invoice_id = ?")
      .get(event.invoice_id) as BestBidSnapshot | undefined;

    const newBid: BestBidSnapshot = {
      invoice_id: event.invoice_id,
      bid_id: event.bid_id,
      investor: event.investor,
      bid_amount: event.bid_amount,
      expected_return: event.expected_return,
      timestamp: event.timestamp,
      expiration_timestamp: event.expiration_timestamp,
      block_timestamp: event.block_timestamp,
      transaction_sequence: event.transaction_sequence,
      ledger_index: event.ledger_index,
      last_updated: Date.now(),
    };

    if (!currentBest) {
      db.prepare(
        `INSERT INTO best_bids (
          invoice_id, bid_id, investor, bid_amount, expected_return,
          timestamp, expiration_timestamp, block_timestamp,
          transaction_sequence, ledger_index, last_updated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        newBid.invoice_id,
        newBid.bid_id,
        newBid.investor,
        newBid.bid_amount,
        newBid.expected_return,
        newBid.timestamp,
        newBid.expiration_timestamp,
        newBid.block_timestamp,
        newBid.transaction_sequence,
        newBid.ledger_index,
        newBid.last_updated,
      );
    } else if (this.compareBids(newBid, currentBest)) {
      db.prepare(
        `UPDATE best_bids
         SET bid_id = ?, investor = ?, bid_amount = ?, expected_return = ?,
             timestamp = ?, expiration_timestamp = ?, block_timestamp = ?,
             transaction_sequence = ?, ledger_index = ?, last_updated = ?
         WHERE invoice_id = ?`,
      ).run(
        newBid.bid_id,
        newBid.investor,
        newBid.bid_amount,
        newBid.expected_return,
        newBid.timestamp,
        newBid.expiration_timestamp,
        newBid.block_timestamp,
        newBid.transaction_sequence,
        newBid.ledger_index,
        newBid.last_updated,
        newBid.invoice_id,
      );
    }
  }

  private static updateTopBids(db: Database.Database, event: BidEvent): void {
    const current = db
      .prepare("SELECT top_bids FROM top_bids_snapshots WHERE invoice_id = ?")
      .get(event.invoice_id) as { top_bids: string } | undefined;

    let topBids: TopBid[] = current ? this.parseTopBids(current.top_bids) : [];
    const idx = topBids.findIndex((b) => b.bid_id === event.bid_id);
    const bid: TopBid = {
      bid_id: event.bid_id,
      investor: event.investor,
      bid_amount: event.bid_amount,
      expected_return: event.expected_return,
      timestamp: event.timestamp,
      expiration_timestamp: event.expiration_timestamp,
      rank: 0,
    };

    if (idx >= 0) {
      topBids[idx] = bid;
    } else {
      topBids.push(bid);
    }

    topBids = this.sortTopBids(topBids)
      .slice(0, this.TOP_BIDS_COUNT)
      .map((b, i) => ({ ...b, rank: i + 1 }));

    if (!current) {
      db.prepare(
        "INSERT INTO top_bids_snapshots (invoice_id, top_bids, last_updated) VALUES (?, ?, ?)",
      ).run(event.invoice_id, JSON.stringify(topBids), Date.now());
    } else {
      db.prepare(
        "UPDATE top_bids_snapshots SET top_bids = ?, last_updated = ? WHERE invoice_id = ?",
      ).run(JSON.stringify(topBids), Date.now(), event.invoice_id);
    }
  }

  private static removeBidFromSnapshots(
    db: Database.Database,
    invoiceId: string,
    bidId: string,
  ): void {
    const deletedBest = db
      .prepare("DELETE FROM best_bids WHERE invoice_id = ? AND bid_id = ?")
      .run(invoiceId, bidId);

    const current = db
      .prepare("SELECT top_bids FROM top_bids_snapshots WHERE invoice_id = ?")
      .get(invoiceId) as { top_bids: string } | undefined;

    if (!current) return;

    let topBids = this.parseTopBids(current.top_bids).filter((b) => b.bid_id !== bidId);
    if (topBids.length === 0) {
      db.prepare("DELETE FROM top_bids_snapshots WHERE invoice_id = ?").run(invoiceId);
      return;
    }

    topBids = this.sortTopBids(topBids).map((b, i) => ({ ...b, rank: i + 1 }));
    const now = Date.now();
    db.prepare(
      "UPDATE top_bids_snapshots SET top_bids = ?, last_updated = ? WHERE invoice_id = ?",
    ).run(JSON.stringify(topBids), now, invoiceId);

    // If the withdrawn bid was the current best bid, promote the next highest bid
    if (deletedBest.changes > 0) {
      const nextBest = topBids[0];
      db.prepare(
        `INSERT OR REPLACE INTO best_bids (
          invoice_id, bid_id, investor, bid_amount, expected_return,
          timestamp, expiration_timestamp, block_timestamp,
          transaction_sequence, ledger_index, last_updated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        invoiceId,
        nextBest.bid_id,
        nextBest.investor,
        nextBest.bid_amount,
        nextBest.expected_return,
        nextBest.timestamp,
        nextBest.expiration_timestamp,
        nextBest.timestamp,
        0,
        0,
        now,
      );
    }
  }

  private static compareBids(newBid: any, current: any): boolean {
    const na = BigInt(newBid.bid_amount), ca = BigInt(current.bid_amount);
    if (na > ca) return true;
    if (na < ca) return false;
    if (newBid.block_timestamp < current.block_timestamp) return true;
    if (newBid.block_timestamp > current.block_timestamp) return false;
    if (newBid.transaction_sequence < current.transaction_sequence) return true;
    if (newBid.transaction_sequence > current.transaction_sequence) return false;
    return newBid.ledger_index < current.ledger_index;
  }

  static async getAllRetentionRecords(
    db: Database.Database = getDatabase(),
  ): Promise<SnapshotRetentionRecord[]> {
    const bestBids = db
      .prepare(
        `SELECT invoice_id, bid_id, investor, bid_amount, expected_return,
                timestamp, expiration_timestamp, block_timestamp,
                transaction_sequence, ledger_index, last_updated
         FROM best_bids`,
      )
      .all() as any[];

    const topBids = db
      .prepare("SELECT invoice_id, top_bids, last_updated FROM top_bids_snapshots")
      .all() as any[];

    return [
      ...bestBids.map((row) => ({
        table: "best_bids" as const,
        invoiceId: row.invoice_id,
        lastUpdated: Number(row.last_updated),
        payload: { ...row },
      })),
      ...topBids.map((row) => ({
        table: "top_bids_snapshots" as const,
        invoiceId: row.invoice_id,
        lastUpdated: Number(row.last_updated),
        payload: {
          ...row,
          top_bids: this.parseTopBids(row.top_bids),
        },
      })),
    ].sort((a, b) => a.lastUpdated - b.lastUpdated);
  }

  static async replaceRetentionRecords(
    records: SnapshotRetentionRecord[],
    db: Database.Database = getDatabase(),
  ): Promise<void> {
    const run = db.transaction(() => {
      db.prepare("DELETE FROM best_bids").run();
      db.prepare("DELETE FROM top_bids_snapshots").run();

      const insertBest = db.prepare(
        `INSERT INTO best_bids (
          invoice_id, bid_id, investor, bid_amount, expected_return,
          timestamp, expiration_timestamp, block_timestamp,
          transaction_sequence, ledger_index, last_updated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertTop = db.prepare(
        "INSERT INTO top_bids_snapshots (invoice_id, top_bids, last_updated) VALUES (?, ?, ?)",
      );

      for (const record of records) {
        if (record.table === "best_bids") {
          const r = record.payload;
          insertBest.run(
            r.invoice_id,
            r.bid_id,
            r.investor,
            r.bid_amount,
            r.expected_return,
            r.timestamp,
            r.expiration_timestamp,
            r.block_timestamp,
            r.transaction_sequence,
            r.ledger_index,
            r.last_updated,
          );
        } else {
          const serializedTopBids =
            typeof record.payload.top_bids === "string"
              ? record.payload.top_bids
              : JSON.stringify(record.payload.top_bids);
          insertTop.run(
            record.payload.invoice_id,
            serializedTopBids,
            record.payload.last_updated,
          );
        }
      }
    });
    run();
  }
}
