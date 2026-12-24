/**
 * Soroban RPC event poller.
 *
 * Connects the resilient JSON-RPC client (`ReliableRpcClient`) to the atomic,
 * reorg-aware ingestion path (`IngestionStore` / `ingestBatch`) so the backend
 * can index the QuickLendX contract by itself, without any POST to
 * `/api/v1/events`.
 *
 * One poll:
 *  1. Honour backpressure (load shedding) and a pending retention gap.
 *  2. Read the chain head with `getLatestLedger`.
 *  3. Reorg check: compare the stored hash of the checkpoint ledger with the
 *     node's current hash. On mismatch, `rollbackTo(cursor - reorgDepth)`.
 *  4. Fetch contract events since the stored cursor with `getEvents`
 *     (filtered by `CONTRACT_ID`, paginated by the RPC cursor), decode the XDR
 *     topic/value into `IndexedEvent`s and commit them through `ingestBatch`.
 *     A checkpoint is only advanced past a ledger once every event of that
 *     ledger has been seen, so a restart resumes with no gaps and the
 *     (tx_hash, event_index) idempotency key absorbs any re-delivery.
 *  5. Record the new checkpoint hash and report the lag to `lagMonitor`.
 *
 * Retention gap: when the next ledger to index is older than the node's
 * retention window, the poller raises a HIGH alert, persists the gap and stops
 * advancing. It never silently skips ledgers: an operator must run a backfill
 * (`backfillService`) covering the gap and call `resolveRetentionGap(runId)`.
 *
 * Exclusivity: `startEventPoller` runs the poller as a scheduler job guarded
 * by the `scheduler_leases` table, so only one instance polls at a time.
 */

import { config } from "../config";
import { getDatabase } from "../lib/database";
import { Scheduler } from "../lib/scheduler";
import {
  register as registerShutdownStep,
  PRIORITY_INGESTION,
} from "../lib/shutdown";
import {
  ingestBatch,
  SqliteIngestionStore,
  type IndexedEvent,
  type IngestionStore,
} from "./ingestion";
import { decodeScValBase64, type DecodedScVal } from "./scValDecoder";

// ---------------------------------------------------------------------------
// RPC types (Stellar RPC JSON-RPC API)
// ---------------------------------------------------------------------------

export interface RpcCaller {
  call<T>(
    method: string,
    params?: unknown[] | Record<string, unknown>
  ): Promise<T>;
}

export interface RpcLatestLedger {
  /** Hash of the latest ledger (hex). */
  id: string;
  sequence: number;
  protocolVersion?: number;
}

export interface RpcContractEvent {
  type?: string;
  ledger: number;
  ledgerClosedAt?: string;
  contractId?: string;
  /** `<TOID>-<event index>`, e.g. `0000000004294967296-0000000001`. */
  id: string;
  pagingToken?: string;
  /** Base64 XDR `ScVal` per topic. */
  topic: string[];
  /** Base64 XDR `ScVal`. */
  value: string;
  inSuccessfulContractCall?: boolean;
  txHash: string;
  operationIndex?: number;
  transactionIndex?: number;
}

export interface RpcGetEventsResult {
  events: RpcContractEvent[];
  latestLedger: number;
  oldestLedger?: number;
  cursor?: string;
}

export interface RpcGetLedgersResult {
  ledgers: Array<{ hash: string; sequence: number }>;
  latestLedger?: number;
  oldestLedger?: number;
}

// ---------------------------------------------------------------------------
// Topic → event type mapping
// ---------------------------------------------------------------------------

/**
 * Every topic symbol emitted by the contract
 * (`quicklendx-contracts/src/events/topics.rs`). A test keeps this list in
 * sync with the Rust constants.
 */
export const KNOWN_CONTRACT_TOPICS: readonly string[] = [
  "invoice_uploaded",
  "invoice_verified",
  "invoice_cancelled",
  "invoice_settled",
  "invoice_defaulted",
  "invoice_expired",
  "partial_payment",
  "payment_recorded",
  "repayment_allocated",
  "invoice_settled_final",
  "invoice_funded",
  "bid_placed",
  "bid_accepted",
  "bid_withdrawn",
  "bid_cancelled",
  "bid_expired",
  "escrow_created",
  "escrow_released",
  "escrow_refunded",
  "investment_withdrawn",
  "position_offered",
  "position_transferred",
  "position_offer_cancelled",
  "dispute_created",
  "dispute_under_review",
  "dispute_resolved",
  "dispute_rejected",
  "treasury_rotation_initiated",
  "treasury_rotation_confirmed",
  "treasury_rotation_cancelled",
  "invoice_frozen",
  "migration_started",
  "migration_completed",
  "migration_rolled_back",
  "migration_failed",
  "migration_step",
  "schema_version_set",
  "upg_sch",
  "upg_can",
  "upg_exe",
  "recovery_recorded",
  "recovery_closed",
  "debtor_nominated",
  "invoice_acknowledged",
  "debtor_payment",
  "invoice_metadata_updated",
  "invoice_metadata_cleared",
  "invoice_category_updated",
  "invoice_tag_added",
  "invoice_tag_removed",
  "invoice_status_updated",
  "bid_ttl_updated",
  "bid_expiry_grace_updated",
  "investor_verified",
  "kyc_submitted",
  "kyc_verified",
  "kyc_rejected",
  "kyc_revoked",
  "investor_frozen",
  "investor_unfrozen",
  "audit_validation",
  "audit_query",
  "ttl_extended",
  "admin_initialized",
  "protocol_initialized",
  "scan_item_failed",
  "paused",
  "unpaused",
  "emergency_withdrawal_initiated",
  "emergency_withdrawal_executed",
  "emergency_withdrawal_cancelled",
  "admin_set",
  "incident_mode_entered",
  "incident_mode_exited",
  "backup_created",
  "backup_restored",
  "backup_validated",
  "backup_archived",
  "retention_policy_updated",
  "backups_cleaned",
  "insurance_added",
  "insurance_premium_collected",
  "insurance_claimed",
  "platform_fee_updated",
  "fee_structure_updated",
  "platform_fee_routed",
  "platform_fee_config_updated",
  "treasury_configured",
  "profit_fee_breakdown",
  "revenue_distributed",
];

const KNOWN_TOPIC_SET = new Set(KNOWN_CONTRACT_TOPICS);

/** Topics whose processor name is not the plain PascalCase of the symbol. */
const TOPIC_TYPE_OVERRIDES: Readonly<Record<string, string>> = {
  // EventProcessor and the projections both key invoice creation on this name.
  invoice_uploaded: "InvoiceCreated",
  upg_sch: "UpgradeScheduled",
  upg_can: "UpgradeCancelled",
  upg_exe: "UpgradeExecuted",
};

/** Type recorded for events whose XDR could not be decoded at all. */
export const UNDECODABLE_EVENT_TYPE = "UndecodableContractEvent";

function pascalCase(symbol: string): string {
  return symbol
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Map a contract topic symbol to the `type` name `EventProcessor.processEvent`
 * and the projections expect. Unknown topics keep their raw symbol.
 */
export function topicToEventType(topic: string): {
  type: string;
  known: boolean;
} {
  if (!KNOWN_TOPIC_SET.has(topic)) return { type: topic, known: false };
  return {
    type: TOPIC_TYPE_OVERRIDES[topic] ?? pascalCase(topic),
    known: true,
  };
}

// ---------------------------------------------------------------------------
// RPC event → IndexedEvent
// ---------------------------------------------------------------------------

/**
 * Derive a per-transaction event index from the RPC event id
 * (`<TOID>-<index>`). The low 12 bits of the TOID are the operation index;
 * Soroban transactions carry a single operation, but the index is scaled so
 * events of different operations can never collide.
 */
export function eventIndexFromId(id: string): number {
  const match = /^(\d+)-(\d+)$/.exec(id);
  if (!match) throw new Error(`Invalid RPC event id: ${id}`);
  const opIndex = Number(BigInt(match[1]) & BigInt(0xfff));
  const seq = Number(match[2]);
  if (!Number.isSafeInteger(seq) || seq >= 1_000_000) {
    throw new Error(`RPC event index out of range: ${id}`);
  }
  return opIndex * 1_000_000 + seq;
}

export type PollerWarn = (
  message: string,
  meta?: Record<string, unknown>
) => void;

/**
 * Convert one RPC event into an `IndexedEvent`.
 *
 * Never throws for bad XDR or unknown topics: the event is still returned (so
 * it lands in the raw store) and `warn` is called, so one odd event cannot
 * stop the batch. Throws only when the envelope itself is unusable (no tx
 * hash / ledger / id), which `ingestBatch` would reject anyway.
 */
export function toIndexedEvent(
  event: RpcContractEvent,
  warn: PollerWarn
): IndexedEvent {
  if (!event || typeof event.txHash !== "string" || !event.txHash) {
    throw new Error("RPC event without txHash");
  }
  if (!Number.isInteger(event.ledger) || event.ledger < 0) {
    throw new Error(`RPC event ${event.id} has invalid ledger`);
  }
  const eventIndex = eventIndexFromId(event.id);
  const rpcMeta = {
    id: event.id,
    contractId: event.contractId ?? null,
    ledgerClosedAt: event.ledgerClosedAt ?? null,
  };

  let topics: DecodedScVal[];
  let value: DecodedScVal;
  try {
    topics = (event.topic ?? []).map(decodeScValBase64);
    value = decodeScValBase64(event.value);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warn("event_poller_undecodable_event", { id: event.id, reason });
    return {
      ledger: event.ledger,
      txHash: event.txHash,
      eventIndex,
      type: UNDECODABLE_EVENT_TYPE,
      payload: {
        _rpc: {
          ...rpcMeta,
          topic: event.topic,
          value: event.value,
          decodeError: reason,
        },
      },
    };
  }

  const name = typeof topics[0] === "string" ? topics[0] : null;
  const { type, known } = name
    ? topicToEventType(name)
    : { type: UNDECODABLE_EVENT_TYPE, known: false };
  if (!known) {
    warn("event_poller_unknown_topic", { id: event.id, topic: name });
  }

  const payload: Record<string, unknown> =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? { ...value }
      : { value };
  payload._rpc = { ...rpcMeta, topics: topics.slice(1) };

  return {
    ledger: event.ledger,
    txHash: event.txHash,
    eventIndex,
    type,
    payload,
  };
}

// ---------------------------------------------------------------------------
// Poller state (checkpoint hash + retention gap)
// ---------------------------------------------------------------------------

export interface PollerCheckpoint {
  ledger: number;
  /** Hash of `ledger` as reported by the node when it was committed. */
  hash: string | null;
}

export interface RetentionGap {
  /** First ledger the poller still needs. */
  fromLedger: number;
  /** Oldest ledger the node still serves, when known. */
  oldestAvailableLedger: number | null;
  detectedAt: string;
}

export interface PollerStateStore {
  getCheckpoint(): Promise<PollerCheckpoint | null>;
  setCheckpoint(checkpoint: PollerCheckpoint): Promise<void>;
  getRetentionGap(): Promise<RetentionGap | null>;
  setRetentionGap(gap: RetentionGap | null): Promise<void>;
}

export class InMemoryPollerStateStore implements PollerStateStore {
  private checkpoint: PollerCheckpoint | null = null;
  private gap: RetentionGap | null = null;

  async getCheckpoint(): Promise<PollerCheckpoint | null> {
    return this.checkpoint ? { ...this.checkpoint } : null;
  }
  async setCheckpoint(checkpoint: PollerCheckpoint): Promise<void> {
    this.checkpoint = { ...checkpoint };
  }
  async getRetentionGap(): Promise<RetentionGap | null> {
    return this.gap ? { ...this.gap } : null;
  }
  async setRetentionGap(gap: RetentionGap | null): Promise<void> {
    this.gap = gap ? { ...gap } : null;
  }
}

const CHECKPOINT_KEY = "event_poller_checkpoint";
const RETENTION_GAP_KEY = "event_poller_retention_gap";

/**
 * Stores the poller state in `indexer_state` (v001) next to the
 * `ingestion_cursor` row, as JSON in `value_json`.
 */
export class SqlitePollerStateStore implements PollerStateStore {
  private readJson<T>(key: string): T | null {
    const row = getDatabase()
      .prepare("SELECT value_json FROM indexer_state WHERE key = ?")
      .get(key) as { value_json: string | null } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  private writeJson(key: string, value: unknown): void {
    getDatabase()
      .prepare(
        `INSERT INTO indexer_state (key, value_json, updated_at, updated_by)
         VALUES (?, ?, datetime('now'), 'event-poller')
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`
      )
      .run(key, value === null ? null : JSON.stringify(value));
  }

  async getCheckpoint(): Promise<PollerCheckpoint | null> {
    return this.readJson<PollerCheckpoint>(CHECKPOINT_KEY);
  }
  async setCheckpoint(checkpoint: PollerCheckpoint): Promise<void> {
    this.writeJson(CHECKPOINT_KEY, checkpoint);
  }
  async getRetentionGap(): Promise<RetentionGap | null> {
    return this.readJson<RetentionGap>(RETENTION_GAP_KEY);
  }
  async setRetentionGap(gap: RetentionGap | null): Promise<void> {
    this.writeJson(RETENTION_GAP_KEY, gap);
  }
}

// ---------------------------------------------------------------------------
// Poller
// ---------------------------------------------------------------------------

export type PollStatus =
  "ok" | "idle" | "backpressure" | "retention_gap" | "error" | "stopped";

export interface PollResult {
  status: PollStatus;
  /** Committed cursor after the poll (null when nothing indexed yet). */
  cursor: number | null;
  latestLedger: number | null;
  eventsStored: number;
  eventsSkipped: number;
  pages: number;
  reorg: { from: number; to: number } | null;
  error?: string;
}

export type AlertSeverity = "LOW" | "MEDIUM" | "HIGH";
export type AlertFn = (
  key: string,
  severity: AlertSeverity,
  message: string
) => Promise<unknown>;

export interface ChainHeadObserver {
  observe(lag: number): unknown;
  recordRollback(cursor: number): void;
}

export interface BackfillRunLookup {
  getRun(
    runId: string
  ): {
    id: string;
    startLedger: number;
    endLedger: number;
    dryRun: boolean;
    status: string;
  } | null;
}

export interface EventPollerOptions {
  rpc: RpcCaller;
  store: IngestionStore;
  state: PollerStateStore;
  contractId: string;
  pageLimit?: number;
  intervalMs?: number;
  /** Ledger to start from when nothing has been indexed yet (default: chain head). */
  startLedger?: number;
  /** Ledgers to rewind when a reorg is detected. */
  reorgDepth?: number;
  /** Pages fetched per poll before yielding (progress permitting). */
  maxPagesPerPoll?: number;
  /** Consecutive failed polls before an outage alert is raised. */
  outageAlertThreshold?: number;
  alert?: AlertFn;
  chainHead?: ChainHeadObserver;
  /** Returns true when the API is shedding load; the poll is then skipped. */
  isOverloaded?: () => boolean;
  backfill?: BackfillRunLookup;
  warn?: PollerWarn;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class RetentionGapError extends Error {
  constructor(
    message: string,
    readonly oldestAvailableLedger: number | null
  ) {
    super(message);
    this.name = "RetentionGapError";
  }
}

const RETENTION_GAP_PATTERN =
  /startLedger must be between|before the oldest ledger|older than the oldest|outside of the retention|ledger range is not available/i;

/** Classify an RPC error as a retention-window miss. */
export function parseRetentionGapError(
  error: unknown
): RetentionGapError | null {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (!RETENTION_GAP_PATTERN.test(message)) return null;
  const oldest = /oldest ledger:?\s*(\d+)/i.exec(message);
  return new RetentionGapError(message, oldest ? Number(oldest[1]) : null);
}

const defaultWarn: PollerWarn = (message, meta) => {
  if (process.env.NODE_ENV !== "test")
    console.warn(`[EventPoller] ${message}`, meta ?? {});
};

const defaultAlert: AlertFn = async (key, severity, message) => {
  const { alertRouter, Severity } = await import("./alertRouter");
  return alertRouter.routeAlert(key, Severity[severity], message);
};

export class EventPoller {
  private readonly rpc: RpcCaller;
  private readonly store: IngestionStore;
  private readonly state: PollerStateStore;
  private readonly contractId: string;
  private readonly pageLimit: number;
  private readonly intervalMs: number;
  private readonly startLedger: number | undefined;
  private readonly reorgDepth: number;
  private readonly maxPagesPerPoll: number;
  private readonly outageAlertThreshold: number;
  private readonly alert: AlertFn;
  private readonly chainHead: ChainHeadObserver | undefined;
  private readonly isOverloaded: () => boolean;
  private readonly backfill: BackfillRunLookup | undefined;
  private readonly warn: PollerWarn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  private stopped = false;
  private polling: Promise<PollResult> | null = null;
  private consecutiveFailures = 0;

  constructor(options: EventPollerOptions) {
    if (!options.contractId)
      throw new Error("EventPoller requires a contractId");
    this.rpc = options.rpc;
    this.store = options.store;
    this.state = options.state;
    this.contractId = options.contractId;
    this.pageLimit = options.pageLimit ?? 200;
    this.intervalMs = options.intervalMs ?? 5_000;
    this.startLedger = options.startLedger;
    this.reorgDepth = Math.max(1, options.reorgDepth ?? 16);
    this.maxPagesPerPoll = Math.max(1, options.maxPagesPerPoll ?? 10);
    this.outageAlertThreshold = Math.max(1, options.outageAlertThreshold ?? 5);
    this.alert = options.alert ?? defaultAlert;
    this.chainHead = options.chainHead;
    this.isOverloaded = options.isOverloaded ?? (() => false);
    this.backfill = options.backfill;
    this.warn = options.warn ?? defaultWarn;
    this.sleep =
      options.sleep ??
      ((ms) =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, ms);
          timer.unref?.();
        }));
    this.now = options.now ?? Date.now;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  get failureStreak(): number {
    return this.consecutiveFailures;
  }

  /** Stop polling; resolves once an in-flight poll has finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.polling) await this.polling.catch(() => undefined);
  }

  /**
   * Poll repeatedly until `durationMs` has elapsed or the poller is stopped.
   * Used as the body of the leased scheduler job: the caller sizes
   * `durationMs` below the lease so two instances never overlap.
   */
  async runFor(durationMs: number): Promise<void> {
    const deadline = this.now() + durationMs;
    while (!this.stopped && this.now() < deadline) {
      const result = await this.pollOnce(deadline);
      if (this.stopped) break;
      const backoff =
        result.status === "error"
          ? this.intervalMs *
            Math.min(2 ** Math.max(0, this.consecutiveFailures - 1), 8)
          : this.intervalMs;
      const remaining = deadline - this.now();
      if (remaining <= 0) break;
      await this.sleep(Math.min(backoff, remaining));
    }
  }

  /** Run a single poll. Concurrent calls share the in-flight poll. */
  pollOnce(deadline = Number.POSITIVE_INFINITY): Promise<PollResult> {
    if (!this.polling) {
      this.polling = this.doPoll(deadline).finally(() => {
        this.polling = null;
      });
    }
    return this.polling;
  }

  /**
   * Clear a retention gap after an operator has backfilled it.
   *
   * The backfill run must be completed, not a dry run, and cover every ledger
   * from the first missing ledger up to (at least) the node's oldest retained
   * ledger minus one. The cursor then moves to the end of the backfilled range
   * and normal polling resumes from there.
   */
  async resolveRetentionGap(runId: string): Promise<{ cursor: number }> {
    const gap = await this.state.getRetentionGap();
    if (!gap) throw new Error("No retention gap is pending");
    if (!this.backfill) throw new Error("No backfill service configured");
    const run = this.backfill.getRun(runId);
    if (!run) throw new Error(`Backfill run ${runId} not found`);
    if (run.dryRun) throw new Error(`Backfill run ${runId} is a dry run`);
    if (run.status !== "completed") {
      throw new Error(`Backfill run ${runId} is ${run.status}, not completed`);
    }
    const mustReach = (gap.oldestAvailableLedger ?? gap.fromLedger + 1) - 1;
    if (run.startLedger > gap.fromLedger || run.endLedger < mustReach) {
      throw new Error(
        `Backfill run ${runId} covers ${run.startLedger}-${run.endLedger}, ` +
          `but the gap needs ${gap.fromLedger}-${mustReach}`
      );
    }
    const current = await this.store.getCursor();
    if (current === null || run.endLedger > current) {
      await ingestBatch(this.store, [], run.endLedger);
    }
    await this.state.setCheckpoint({ ledger: run.endLedger, hash: null });
    await this.state.setRetentionGap(null);
    return { cursor: Math.max(run.endLedger, current ?? run.endLedger) };
  }

  // -------------------------------------------------------------------------

  private result(
    partial: Partial<PollResult> & { status: PollStatus }
  ): PollResult {
    return {
      cursor: null,
      latestLedger: null,
      eventsStored: 0,
      eventsSkipped: 0,
      pages: 0,
      reorg: null,
      ...partial,
    };
  }

  private async doPoll(deadline: number): Promise<PollResult> {
    if (this.stopped) {
      return this.result({
        status: "stopped",
        cursor: await this.store.getCursor(),
      });
    }
    if (this.isOverloaded()) {
      return this.result({
        status: "backpressure",
        cursor: await this.store.getCursor(),
      });
    }

    const pendingGap = await this.state.getRetentionGap();
    if (pendingGap) {
      await this.raiseRetentionGapAlert(pendingGap);
      return this.result({
        status: "retention_gap",
        cursor: await this.store.getCursor(),
      });
    }

    let cursor: number | null = null;
    let latestLedger: number | null = null;
    try {
      const latest = await this.rpc.call<RpcLatestLedger>("getLatestLedger");
      latestLedger = latest.sequence;
      cursor = await this.store.getCursor();

      const reorg = await this.detectReorg(cursor, latest);
      if (reorg) cursor = reorg.to;

      const start =
        cursor === null ? (this.startLedger ?? latest.sequence) : cursor + 1;
      if (start > latest.sequence) {
        this.onSuccess(latest.sequence, cursor);
        return this.result({ status: "idle", cursor, latestLedger, reorg });
      }

      const fetched = await this.fetchAndCommit(start, cursor, deadline);
      cursor = fetched.cursor;
      latestLedger = Math.max(
        latestLedger,
        fetched.latestLedger ?? latestLedger
      );

      if (cursor !== null && fetched.committed) {
        await this.state.setCheckpoint({
          ledger: cursor,
          hash: await this.ledgerHash(cursor, latest),
        });
      }

      this.onSuccess(latestLedger, cursor);
      return this.result({
        status: fetched.committed || reorg ? "ok" : "idle",
        cursor,
        latestLedger,
        eventsStored: fetched.eventsStored,
        eventsSkipped: fetched.eventsSkipped,
        pages: fetched.pages,
        reorg,
      });
    } catch (error) {
      if (error instanceof RetentionGapError) {
        const from =
          (cursor ?? this.startLedger ?? 0) + (cursor === null ? 0 : 1);
        const gap: RetentionGap = {
          fromLedger: from,
          oldestAvailableLedger: error.oldestAvailableLedger,
          detectedAt: new Date(this.now()).toISOString(),
        };
        await this.state.setRetentionGap(gap);
        await this.raiseRetentionGapAlert(gap);
        return this.result({
          status: "retention_gap",
          cursor,
          latestLedger,
          error: error.message,
        });
      }
      return this.onFailure(error, cursor, latestLedger);
    }
  }

  private onSuccess(latestLedger: number, cursor: number | null): void {
    this.consecutiveFailures = 0;
    if (this.chainHead) {
      const lag = cursor === null ? 0 : Math.max(0, latestLedger - cursor);
      try {
        this.chainHead.observe(lag);
      } catch {
        // Metrics must not break ingestion.
      }
    }
  }

  private async onFailure(
    error: unknown,
    cursor: number | null,
    latestLedger: number | null
  ): Promise<PollResult> {
    this.consecutiveFailures++;
    const message = error instanceof Error ? error.message : String(error);
    this.warn("event_poller_poll_failed", {
      message,
      streak: this.consecutiveFailures,
    });
    if (this.consecutiveFailures === this.outageAlertThreshold) {
      await this.safeAlert(
        "event-poller:rpc-outage",
        "MEDIUM",
        `Event poller failed ${this.consecutiveFailures} consecutive polls: ${message}`
      );
    }
    let committed = cursor;
    try {
      committed = await this.store.getCursor();
    } catch {
      // keep last known cursor
    }
    return this.result({
      status: "error",
      cursor: committed,
      latestLedger,
      error: message,
    });
  }

  private async safeAlert(
    key: string,
    severity: AlertSeverity,
    message: string
  ): Promise<void> {
    try {
      await this.alert(key, severity, message);
    } catch (error) {
      this.warn("event_poller_alert_failed", {
        key,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async raiseRetentionGapAlert(gap: RetentionGap): Promise<void> {
    const oldest =
      gap.oldestAvailableLedger === null
        ? "unknown"
        : String(gap.oldestAvailableLedger);
    await this.safeAlert(
      "event-poller:retention-gap",
      "HIGH",
      `Event poller halted: ledger ${gap.fromLedger} is outside the RPC retention window ` +
        `(oldest available: ${oldest}). Run a backfill covering the gap, then resolve it; ` +
        `no ledgers were skipped.`
    );
  }

  /** Hash of `sequence` from the node, or null when the node cannot say. */
  private async ledgerHash(
    sequence: number,
    latest: RpcLatestLedger
  ): Promise<string | null> {
    if (sequence === latest.sequence) return latest.id ?? null;
    try {
      const res = await this.rpc.call<RpcGetLedgersResult>("getLedgers", {
        startLedger: sequence,
        pagination: { limit: 1 },
      });
      const ledger = res?.ledgers?.find((l) => l.sequence === sequence);
      return ledger?.hash ?? null;
    } catch {
      return null;
    }
  }

  private async detectReorg(
    cursor: number | null,
    latest: RpcLatestLedger
  ): Promise<{ from: number; to: number } | null> {
    if (cursor === null) return null;
    const checkpoint = await this.state.getCheckpoint();
    if (!checkpoint || checkpoint.ledger !== cursor || !checkpoint.hash)
      return null;
    if (cursor > latest.sequence) {
      // The node is behind our checkpoint: it cannot vouch for the hash yet.
      return null;
    }
    const current = await this.ledgerHash(cursor, latest);
    if (current === null || current === checkpoint.hash) return null;

    const target = Math.max(0, cursor - this.reorgDepth);
    await this.store.rollbackTo(target);
    try {
      this.chainHead?.recordRollback(target);
    } catch {
      // Metrics must not break recovery.
    }
    await this.state.setCheckpoint({ ledger: target, hash: null });
    await this.safeAlert(
      "event-poller:reorg",
      "MEDIUM",
      `Ledger ${cursor} hash changed (${checkpoint.hash} -> ${current}); ` +
        `rolled back to ledger ${target} and re-ingesting.`
    );
    return { from: cursor, to: target };
  }

  private async fetchAndCommit(
    start: number,
    initialCursor: number | null,
    deadline: number
  ): Promise<{
    cursor: number | null;
    latestLedger: number | null;
    committed: boolean;
    eventsStored: number;
    eventsSkipped: number;
    pages: number;
  }> {
    let committedCursor = initialCursor;
    let committed = false;
    let eventsStored = 0;
    let eventsSkipped = 0;
    let pages = 0;
    let pageCursor: string | undefined;
    let pending: IndexedEvent[] = [];
    let latestLedger: number | null = null;

    const commit = async (
      events: IndexedEvent[],
      through: number
    ): Promise<void> => {
      const res = await ingestBatch(this.store, events, through);
      if (!res.skipped) {
        committedCursor = res.cursor;
        committed = true;
        eventsStored += res.eventsStored;
        eventsSkipped += res.eventsSkipped;
      }
    };

    for (;;) {
      if (this.stopped) break;
      const params: Record<string, unknown> = {
        filters: [{ type: "contract", contractIds: [this.contractId] }],
        pagination: pageCursor
          ? { cursor: pageCursor, limit: this.pageLimit }
          : { limit: this.pageLimit },
      };
      if (!pageCursor) params.startLedger = start;

      let page: RpcGetEventsResult;
      try {
        page = await this.rpc.call<RpcGetEventsResult>("getEvents", params);
      } catch (error) {
        const gap = parseRetentionGapError(error);
        if (gap) throw gap;
        throw error;
      }
      pages++;
      if (
        !page ||
        !Array.isArray(page.events) ||
        !Number.isInteger(page.latestLedger)
      ) {
        throw new Error("Malformed getEvents response");
      }
      if (
        !pageCursor &&
        typeof page.oldestLedger === "number" &&
        page.oldestLedger > start
      ) {
        throw new RetentionGapError(
          `startLedger ${start} is older than the oldest ledger: ${page.oldestLedger}`,
          page.oldestLedger
        );
      }
      latestLedger = page.latestLedger;

      for (const raw of page.events) {
        if (raw.inSuccessfulContractCall === false) continue;
        if (raw.contractId && raw.contractId !== this.contractId) continue;
        if (raw.ledger < start) continue;
        pending.push(toIndexedEvent(raw, this.warn));
      }

      const full = page.events.length >= this.pageLimit;
      if (!full) {
        // Caught up: every ledger up to the node's head has been seen.
        const through = pending.reduce(
          (max, e) => Math.max(max, e.ledger),
          page.latestLedger
        );
        if (committedCursor === null || through > committedCursor) {
          await commit(pending, through);
        }
        pending = [];
        break;
      }

      // Full page: only ledgers strictly below the last one are complete.
      const lastLedger = page.events[page.events.length - 1].ledger;
      const through = lastLedger - 1;
      if (
        through >= start &&
        (committedCursor === null || through > committedCursor)
      ) {
        await commit(
          pending.filter((e) => e.ledger <= through),
          through
        );
        pending = pending.filter((e) => e.ledger > through);
      }

      const next =
        page.cursor ??
        page.events[page.events.length - 1].pagingToken ??
        page.events[page.events.length - 1].id;
      if (!next || next === pageCursor) break;
      pageCursor = next;

      // Yield after a bounded amount of work, but only once progress has been
      // made, so a single huge ledger cannot stall the poller forever.
      if (
        (pages >= this.maxPagesPerPoll && committed) ||
        this.now() >= deadline
      )
        break;
    }

    return {
      cursor: committedCursor,
      latestLedger,
      committed,
      eventsStored,
      eventsSkipped,
      pages,
    };
  }
}

// ---------------------------------------------------------------------------
// Wiring: scheduler lease + shutdown
// ---------------------------------------------------------------------------

export const EVENT_POLLER_JOB = "event-poller";

export interface EventPollerHandle {
  poller: EventPoller;
  scheduler: Scheduler;
  stop(): Promise<void>;
}

export interface StartEventPollerOverrides {
  rpc?: RpcCaller;
  store?: IngestionStore;
  state?: PollerStateStore;
  scheduler?: Scheduler;
  leaseDurationMs?: number;
}

/**
 * Start the poller when `EVENT_POLL_ENABLED=true`. Returns null when disabled.
 *
 * The poller runs as the `event-poller` scheduler job (every minute). The job
 * holds the `scheduler_leases` row while it polls and returns a few seconds
 * before the lease expires, so at most one instance polls at any time.
 */
export async function startEventPoller(
  overrides: StartEventPollerOverrides = {}
): Promise<EventPollerHandle | null> {
  if (!config.EVENT_POLL_ENABLED) return null;
  if (!config.CONTRACT_ID) {
    throw new Error("EVENT_POLL_ENABLED=true requires CONTRACT_ID");
  }

  const [{ rpcClient }, { lagMonitor }, { backfillService }, loadShedding] =
    await Promise.all([
      import("./rpcClient"),
      import("./lagMonitor"),
      import("./backfillService"),
      import("../middleware/load-shedding"),
    ]);

  const leaseDurationMs = overrides.leaseDurationMs ?? 60_000;
  const poller = new EventPoller({
    rpc: overrides.rpc ?? rpcClient,
    store: overrides.store ?? new SqliteIngestionStore(),
    state: overrides.state ?? new SqlitePollerStateStore(),
    contractId: config.CONTRACT_ID,
    pageLimit: config.EVENT_POLL_PAGE_LIMIT,
    intervalMs: config.EVENT_POLL_INTERVAL_MS,
    startLedger: config.EVENT_POLL_START_LEDGER,
    chainHead: lagMonitor,
    backfill: backfillService,
    isOverloaded: () =>
      loadShedding.getActiveRequests() >= loadShedding.CONCURRENCY_CAP,
  });

  const scheduler =
    overrides.scheduler ??
    new Scheduler({ db: getDatabase(), leaseDurationMs });
  // Leave headroom so the job always finishes before its lease can expire.
  const runMs = Math.max(
    1_000,
    leaseDurationMs - Math.max(5_000, config.EVENT_POLL_INTERVAL_MS)
  );
  scheduler.register(EVENT_POLLER_JOB, "* * * * *", () => poller.runFor(runMs));
  scheduler.start();

  const stop = async (): Promise<void> => {
    await poller.stop();
    await scheduler.stop();
  };
  registerShutdownStep({
    name: "event-poller",
    priority: PRIORITY_INGESTION,
    fn: stop,
  });

  return { poller, scheduler, stop };
}
