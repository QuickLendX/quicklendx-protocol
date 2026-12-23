import path from "path";
import { promises as fs, createReadStream, createWriteStream } from "fs";
import * as zlib from "zlib";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import { createHash } from "crypto";
import { retentionConfig } from "../config";
import { Clock, SystemClock } from "./clock";
import { auditService } from "./auditService";
import { ReconciliationWorker } from "./reconciliationWorker";
import { replayService } from "./replayService";
import {
  FileRawEventStore,
  InMemoryRawEventStore,
} from "./rawEventStore";
import type { SnapshotRetentionRecord } from "./snapshotService";
import { DefaultEventValidator } from "./eventValidator";
import { AuditEntry } from "../types/audit";
import { RawEvent } from "../types/replay";

export interface RetentionPolicy {
  rawEventsMs: number;
  auditLogsMs: number;
  snapshotsMs: number;
  batchSize: number;
  intervalMs: number;
  archiveDir: string;
  actor: string;
  archiveEnabled: boolean;
  archiveAuditLogs?: boolean;
  archiveSnapshots?: boolean;
}

export interface RetentionWorkerStatus {
  running: boolean;
  lastRunAt: string | null;
  lastError: string | null;
}

export interface RetentionCategorySummary {
  retentionMs: number;
  cutoff: string;
  scanned: number;
  eligible: number;
  protected: number;
  purged: number;
  archived: number;
  archivePath: string | null;
}

export interface RetentionRunSummary {
  runId: string;
  startedAt: string;
  completedAt: string;
  dryRun: boolean;
  replayActive: boolean;
  reconciliationActive: boolean;
  minimumReplayLedger: number | null;
  rawEvents: RetentionCategorySummary;
  auditLogs: RetentionCategorySummary;
  snapshots: RetentionCategorySummary;
}

export interface RetentionTimer {
  stop(): void;
}

export interface ReplayRetentionInspector {
  getActiveRetentionLock(): {
    active: boolean;
    minimumLedger: number | null;
    runIds: string[];
  };
}

export interface RetentionRawEventStore {
  getAllEvents(): Promise<RawEvent[]>;
  replaceEvents(events: RawEvent[]): Promise<void>;
}

export interface RetentionAuditLogStore {
  getAllEntries(): AuditEntry[];
  replaceEntries(entries: AuditEntry[]): void;
}

export interface RetentionSnapshotStore {
  getAllRetentionRecords(): Promise<SnapshotRetentionRecord[]>;
  replaceRetentionRecords(records: SnapshotRetentionRecord[]): Promise<void>;
}

export interface RetentionDependencies {
  rawEventStore: RetentionRawEventStore;
  auditLogStore: RetentionAuditLogStore;
  snapshotStore: RetentionSnapshotStore;
  auditTrail: {
    append: typeof auditService.append;
  };
  replayInspector: ReplayRetentionInspector;
  reconciliationInspector: {
    isReconciliationRunning(): boolean;
  };
  archiveWriter: (filePath: string, payload: unknown) => Promise<void>;
}

interface CategorizedRetentionState<T> {
  original: T[];
  kept: T[];
  purged: T[];
  protectedCount: number;
  summary: RetentionCategorySummary;
}

function buildDefaultDependencies(): RetentionDependencies {
  const defaultRawEventStore = new FileRawEventStore(new DefaultEventValidator());

  return {
    rawEventStore: defaultRawEventStore,
    auditLogStore: auditService,
    snapshotStore: {
      getAllRetentionRecords: async () => {
        const { SnapshotService } = await import("./snapshotService");
        return SnapshotService.getAllRetentionRecords();
      },
      replaceRetentionRecords: async (records) => {
        const { SnapshotService } = await import("./snapshotService");
        return SnapshotService.replaceRetentionRecords(records);
      },
    },
    auditTrail: auditService,
    replayInspector: replayService,
    reconciliationInspector: ReconciliationWorker,
    archiveWriter: async (filePath, payload) => {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    },
  };
}

export class RetentionWorker {
  private inFlight = false;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private lastRunAt: string | null = null;
  private lastError: string | null = null;
  private readonly clock: Clock;

  constructor(
    private readonly policy: RetentionPolicy = retentionConfig,
    private readonly dependencies: RetentionDependencies = buildDefaultDependencies(),
    clock: Clock = new SystemClock()
  ) {
    this.clock = clock;
  }

  getStatus(): RetentionWorkerStatus {
    return {
      running: this.inFlight,
      lastRunAt: this.lastRunAt,
      lastError: this.lastError,
    };
  }

  private get archiveAuditLogsEnabled(): boolean {
    return this.policy.archiveAuditLogs ?? this.policy.archiveEnabled;
  }

  private get archiveSnapshotsEnabled(): boolean {
    return this.policy.archiveSnapshots ?? this.policy.archiveEnabled;
  }

  async runOnce(options: { dryRun?: boolean; now?: number } = {}): Promise<RetentionRunSummary> {
    const now = options.now ?? this.clock.now();
    const startedAt = new Date(this.clock.now()).toISOString();
    const runId = `ret_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const dryRun = options.dryRun ?? false;
    const replayLock = this.dependencies.replayInspector.getActiveRetentionLock();
    const reconciliationActive =
      this.dependencies.reconciliationInspector.isReconciliationRunning();

    const [rawEvents, auditEntries, snapshots] = await Promise.all([
      this.dependencies.rawEventStore.getAllEvents(),
      Promise.resolve(this.dependencies.auditLogStore.getAllEntries()),
      this.dependencies.snapshotStore.getAllRetentionRecords(),
    ]);

    const rawState = this.planRawEventRetention(
      rawEvents,
      now,
      replayLock.minimumLedger,
      replayLock.active,
      reconciliationActive
    );
    const auditState = this.planTimestampRetention(
      auditEntries,
      now,
      this.policy.auditLogsMs,
      (entry) => entry.timestamp,
      replayLock.active || reconciliationActive
    );
    const snapshotState = this.planTimestampRetention(
      snapshots,
      now,
      this.policy.snapshotsMs,
      (snapshot) => snapshot.lastUpdated,
      replayLock.active || reconciliationActive
    );

    let completedAt: string;
    if (!dryRun) {
      completedAt = await this.commitRetentionRun(
        runId,
        rawState,
        auditState,
        snapshotState,
        startedAt,
        replayLock.active,
        replayLock.minimumLedger,
        reconciliationActive
      );
    } else {
      completedAt = new Date(this.clock.now()).toISOString();
    }

    return {
      runId,
      startedAt,
      completedAt,
      dryRun,
      replayActive: replayLock.active,
      reconciliationActive,
      minimumReplayLedger: replayLock.minimumLedger,
      rawEvents: rawState.summary,
      auditLogs: auditState.summary,
      snapshots: snapshotState.summary,
    };
  }

  start(): RetentionTimer {
    this.stopped = false;
    const scheduleNext = () => {
      if (this.stopped) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.runScheduled(scheduleNext);
      }, this.policy.intervalMs);
      // Do not keep the Node.js process alive only for the retention timer.
      this.timer.unref?.();
    };
    scheduleNext();

    return {
      stop: () => {
        this.stopped = true;
        if (this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
      },
    };
  }

  private async runScheduled(scheduleNext: () => void): Promise<void> {
    try {
      if (!this.inFlight) {
        await this.executeScheduledRun();
      }
    } finally {
      scheduleNext();
    }
  }

  private async executeScheduledRun(): Promise<void> {
    this.inFlight = true;
    try {
      await this.runOnce();
      this.lastRunAt = new Date(this.clock.now()).toISOString();
      this.lastError = null;
    } catch (error) {
      this.lastRunAt = new Date(this.clock.now()).toISOString();
      this.lastError = error instanceof Error ? error.message : String(error);
      console.error("[Retention] Scheduled run failed:", error);
    } finally {
      this.inFlight = false;
    }
  }

  private async commitRetentionRun(
    runId: string,
    rawState: CategorizedRetentionState<RawEvent>,
    auditState: CategorizedRetentionState<AuditEntry>,
    snapshotState: CategorizedRetentionState<SnapshotRetentionRecord>,
    startedAt: string,
    replayActive: boolean,
    minimumReplayLedger: number | null,
    reconciliationActive: boolean
  ): Promise<string> {
    const mutated = {
      rawEvents: false,
      auditLogs: false,
      snapshots: false,
    };

    try {
      if (rawState.purged.length > 0) {
        if (this.policy.archiveEnabled) {
          const paths = await this.archiveRawEventsGzip(rawState.purged);
          rawState.summary.archivePath = paths.join(",");
          rawState.summary.archived = rawState.purged.length;
        } else {
          rawState.summary.archivePath = null;
          rawState.summary.archived = 0;
        }
      } else {
        rawState.summary.archivePath = null;
        rawState.summary.archived = 0;
      }

      if (auditState.purged.length > 0 && this.archiveAuditLogsEnabled) {
        auditState.summary.archivePath = await this.archiveCategory(
          runId,
          "audit-logs",
          auditState.purged
        );
        auditState.summary.archived = auditState.purged.length;
      } else {
        auditState.summary.archivePath = null;
        auditState.summary.archived = 0;
      }

      if (snapshotState.purged.length > 0 && this.archiveSnapshotsEnabled) {
        snapshotState.summary.archivePath = await this.archiveCategory(
          runId,
          "snapshots",
          snapshotState.purged
        );
        snapshotState.summary.archived = snapshotState.purged.length;
      } else {
        snapshotState.summary.archivePath = null;
        snapshotState.summary.archived = 0;
      }

      if (rawState.purged.length > 0) {
        await this.dependencies.rawEventStore.replaceEvents(rawState.kept);
        mutated.rawEvents = true;
      }

      if (auditState.purged.length > 0) {
        this.dependencies.auditLogStore.replaceEntries(auditState.kept);
        mutated.auditLogs = true;
      }

      if (snapshotState.purged.length > 0) {
        await this.dependencies.snapshotStore.replaceRetentionRecords(snapshotState.kept);
        mutated.snapshots = true;
      }

      const completedAt = new Date(this.clock.now()).toISOString();
      this.dependencies.auditTrail.append({
        actor: this.policy.actor,
        operation: "RETENTION_RUN",
        params: {
          runId,
          startedAt,
          completedAt,
          replayActive,
          reconciliationActive,
          minimumReplayLedger,
          rawEvents: rawState.summary,
          auditLogs: auditState.summary,
          snapshots: snapshotState.summary,
        },
        redactedParams: {
          runId,
          startedAt,
          completedAt,
          replayActive,
          reconciliationActive,
          minimumReplayLedger,
          rawEvents: rawState.summary,
          auditLogs: auditState.summary,
          snapshots: snapshotState.summary,
        },
        ip: "127.0.0.1",
        userAgent: "retention-worker",
        effect: `Purged ${rawState.summary.purged} raw events, ${auditState.summary.purged} audit logs, and ${snapshotState.summary.purged} snapshots`,
        success: true,
      });
      return completedAt;
    } catch (error) {
      await this.rollbackRetentionRun(mutated, rawState, auditState, snapshotState);
      throw error;
    }
  }

  private async rollbackRetentionRun(
    mutated: { rawEvents: boolean; auditLogs: boolean; snapshots: boolean },
    rawState: CategorizedRetentionState<RawEvent>,
    auditState: CategorizedRetentionState<AuditEntry>,
    snapshotState: CategorizedRetentionState<SnapshotRetentionRecord>
  ): Promise<void> {
    if (mutated.snapshots) {
      await this.dependencies.snapshotStore.replaceRetentionRecords(snapshotState.original);
    }
    if (mutated.auditLogs) {
      this.dependencies.auditLogStore.replaceEntries(auditState.original);
    }
    if (mutated.rawEvents) {
      await this.dependencies.rawEventStore.replaceEvents(rawState.original);
    }
  }

  private async archiveCategory<T>(runId: string, name: string, rows: T[]): Promise<string | null> {
    if (rows.length === 0) {
      return null;
    }

    const archivePath = path.join(
      this.policy.archiveDir,
      `${runId}-${name}.json`
    );
    await this.dependencies.archiveWriter(archivePath, rows);
    return archivePath;
  }

  async archiveAndCleanupRawEvents(options: { dryRun?: boolean; now?: number } = {}): Promise<RetentionCategorySummary> {
    const now = options.now ?? this.clock.now();
    const dryRun = options.dryRun ?? false;
    const replayLock = this.dependencies.replayInspector.getActiveRetentionLock();
    const reconciliationActive =
      this.dependencies.reconciliationInspector.isReconciliationRunning();

    const events = await this.dependencies.rawEventStore.getAllEvents();
    const rawState = this.planRawEventRetention(
      events,
      now,
      replayLock.minimumLedger,
      replayLock.active,
      reconciliationActive
    );

    if (dryRun) {
      return rawState.summary;
    }

    if (rawState.purged.length > 0) {
      if (this.policy.archiveEnabled) {
        const paths = await this.archiveRawEventsGzip(rawState.purged);
        rawState.summary.archivePath = paths.join(",");
        rawState.summary.archived = rawState.purged.length;
      } else {
        rawState.summary.archivePath = null;
        rawState.summary.archived = 0;
      }
      await this.dependencies.rawEventStore.replaceEvents(rawState.kept);
    }

    return rawState.summary;
  }

  private async archiveRawEventsGzip(purged: RawEvent[]): Promise<string[]> {
    if (purged.length === 0) {
      return [];
    }

    const groups: { [month: string]: RawEvent[] } = {};
    for (const event of purged) {
      const month = event.indexedAt.slice(0, 7); // "YYYY-MM"
      if (!groups[month]) {
        groups[month] = [];
      }
      groups[month].push(event);
    }

    const archivePaths: string[] = [];
    for (const [month, events] of Object.entries(groups)) {
      const fileName = `raw-events-${month}.jsonl.gz`;
      const filePath = path.join(this.policy.archiveDir, fileName);
      await fs.mkdir(path.dirname(filePath), { recursive: true });

      const content = events.map((e) => JSON.stringify(e)).join("\n") + "\n";

      // Record the existing byte length so verification can read only the new
      // gzip member appended by this run.
      let offset = 0;
      try {
        offset = (await fs.stat(filePath)).size;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") {
          throw error;
        }
      }

      // Append using gzip pipeline
      const readable = Readable.from([content]);
      const gzip = zlib.createGzip();
      const writeStream = createWriteStream(filePath, { flags: "a" });
      await pipeline(readable, gzip, writeStream);

      const appendedLength = (await fs.stat(filePath)).size - offset;

      // Verify only the newly appended member.
      await this.verifyArchive(filePath, offset, appendedLength, content);

      // Compute checksum of the .gz file and write it
      const checksum = await this.computeSha256(filePath);
      const checksumPath = `${filePath}.sha256`;
      await fs.writeFile(checksumPath, checksum, "utf8");

      archivePaths.push(filePath);
    }

    return archivePaths;
  }

  private async verifyArchive(
    filePath: string,
    offset: number,
    length: number,
    appendedContent: string
  ): Promise<void> {
    if (length <= 0) {
      throw new Error(`Archive verification failed for ${filePath}: appended member is empty.`);
    }

    const memberBuffer = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = createReadStream(filePath, {
        start: offset,
        end: offset + length - 1,
      });
      stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      stream.on("end", () => resolve(Buffer.concat(chunks)));
      stream.on("error", reject);
    });

    return new Promise<void>((resolve, reject) => {
      zlib.gunzip(memberBuffer, (err, decompressed) => {
        if (err) {
          return reject(new Error(`Failed to decompress archive ${filePath}: ${err.message}`));
        }
        const text = decompressed.toString("utf8");
        if (!text.endsWith(appendedContent)) {
          return reject(new Error(`Archive verification failed for ${filePath}: appended content not found at the end.`));
        }
        resolve();
      });
    });
  }

  private async computeSha256(filePath: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const hash = createHash("sha256");
      const stream = createReadStream(filePath);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(hash.digest("hex")));
    });
  }

  private planRawEventRetention(
    events: RawEvent[],
    now: number,
    minimumReplayLedger: number | null,
    replayActive: boolean,
    reconciliationActive: boolean
  ): CategorizedRetentionState<RawEvent> {
    const cutoff = new Date(now - this.policy.rawEventsMs).toISOString();
    const expired = events.filter((event) => event.indexedAt <= cutoff);
    const protectedEvents = expired.filter((event) =>
      event.complianceHold ||
      reconciliationActive ||
      (replayActive && minimumReplayLedger !== null && event.ledger >= minimumReplayLedger)
    );
    const purged = expired
      .filter((event) => !event.complianceHold)
      .filter(
        (event) =>
          !reconciliationActive &&
          !(replayActive && minimumReplayLedger !== null && event.ledger >= minimumReplayLedger)
      )
      .slice(0, this.policy.batchSize);
    const purgedIds = new Set(purged.map((event) => event.id));
    const kept = events.filter((event) => !purgedIds.has(event.id));

    return {
      original: events,
      kept,
      purged,
      protectedCount: protectedEvents.length,
      summary: {
        retentionMs: this.policy.rawEventsMs,
        cutoff,
        scanned: events.length,
        eligible: expired.length,
        protected: protectedEvents.length,
        purged: purged.length,
        archived: 0,
        archivePath: null,
      },
    };
  }

  private planTimestampRetention<T>(
    rows: T[],
    now: number,
    retentionMs: number,
    getTimestamp: (row: T) => string | number,
    protectAllExpired: boolean
  ): CategorizedRetentionState<T> {
    const cutoffDate = new Date(now - retentionMs);
    const cutoff = cutoffDate.toISOString();
    const expired = rows.filter((row) => {
      const rawValue = getTimestamp(row);
      const timestamp =
        typeof rawValue === "number" ? rawValue : new Date(rawValue).getTime();
      return timestamp <= cutoffDate.getTime();
    });
    const purged = protectAllExpired ? [] : expired.slice(0, this.policy.batchSize);
    const purgedIds = new Set(purged);
    const kept = rows.filter((row) => !purgedIds.has(row));

    return {
      original: rows,
      kept,
      purged,
      protectedCount: protectAllExpired ? expired.length : 0,
      summary: {
        retentionMs,
        cutoff,
        scanned: rows.length,
        eligible: expired.length,
        protected: protectAllExpired ? expired.length : 0,
        purged: purged.length,
        archived: 0,
        archivePath: null,
      },
    };
  }
}

export function createRetentionWorker(
  policy: Partial<RetentionPolicy> = {},
  dependencies: Partial<RetentionDependencies> = {},
  clock: Clock = new SystemClock()
): RetentionWorker {
  const mergedPolicy: RetentionPolicy = { ...retentionConfig, ...policy };
  // A caller that overrides archiveEnabled without per-category flags expects
  // the same choice to apply to every category.
  if (policy.archiveEnabled !== undefined && policy.archiveAuditLogs === undefined) {
    mergedPolicy.archiveAuditLogs = policy.archiveEnabled;
  }
  if (policy.archiveEnabled !== undefined && policy.archiveSnapshots === undefined) {
    mergedPolicy.archiveSnapshots = policy.archiveEnabled;
  }
  return new RetentionWorker(
    mergedPolicy,
    { ...buildDefaultDependencies(), ...dependencies },
    clock
  );
}

export const retentionWorker = createRetentionWorker();

export function createInMemoryRetentionWorker(
  rawEventStore: InMemoryRawEventStore,
  dependencies: Partial<RetentionDependencies> = {},
  policy: Partial<RetentionPolicy> = {}
): RetentionWorker {
  return createRetentionWorker(policy, {
    rawEventStore,
    ...dependencies,
  });
}
