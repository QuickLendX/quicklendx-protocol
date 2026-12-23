import path from "path";
import { promises as fs } from "fs";
import { randomUUID } from "crypto";
import {
  RawEvent,
  RawEventStore,
  EventValidator,
} from "../types/replay";
import { getDatabase, getPreparedStatement } from "../lib/database";

/** Typed error when a duplicate (tx_hash, event_index) is detected at the DB layer. */
export class RawEventDuplicateError extends Error {
  readonly code = "RAW_EVENT_DUPLICATE";

  constructor(
    public readonly txHash: string,
    public readonly eventIndex: number,
  ) {
    super(`Duplicate raw event for (${txHash}, ${eventIndex})`);
    this.name = "RawEventDuplicateError";
  }
}

/** Returns true when SQLite reports a UNIQUE constraint violation. */
export function isSqliteUniqueViolation(err: unknown): boolean {
  return (
    err != null &&
    typeof err === "object" &&
    "code" in err &&
    (err as { code: string }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

export interface InsertRawEventResult {
  inserted: boolean;
  txHash: string;
  eventIndex: number;
}

export interface RawEventRow {
  id: string;
  tx_hash: string;
  event_index: number;
  ledger: number;
  type: string;
  payload: string;
  indexed_at: string;
}

const MAX_SEEN_EVENT_IDS = 10_000;

function resolveEventIndex(event: Pick<RawEvent, "eventIndex">): number {
  return event.eventIndex ?? 0;
}

/**
 * Insert a raw event with deep-layer idempotency on (tx_hash, event_index).
 * Duplicate deliveries are ignored (DO NOTHING) unless `replaceOnConflict` is set
 * for reorg recovery, in which case the canonical row is replaced in place.
 */
export function insertRawEvent(
  event: RawEvent,
  options: { replaceOnConflict?: boolean } = {},
): InsertRawEventResult {
  const eventIndex = resolveEventIndex(event);
  const payload = JSON.stringify(event.payload ?? {});
  const indexedAt = event.indexedAt ?? new Date().toISOString();

  const sql = options.replaceOnConflict
    ? `
      INSERT INTO raw_events (
        id, tx_hash, event_index, ledger, type, payload, indexed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tx_hash, event_index) DO UPDATE SET
        id = excluded.id,
        ledger = excluded.ledger,
        type = excluded.type,
        payload = excluded.payload,
        indexed_at = excluded.indexed_at
    `
    : `
      INSERT INTO raw_events (
        id, tx_hash, event_index, ledger, type, payload, indexed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tx_hash, event_index) DO NOTHING
    `;

  try {
    const result = getPreparedStatement(sql).run(
      event.id,
      event.txHash,
      eventIndex,
      event.ledger,
      event.type,
      payload,
      indexedAt,
    ) as { changes: number };

    return {
      inserted: result.changes > 0,
      txHash: event.txHash,
      eventIndex,
    };
  } catch (err) {
    if (isSqliteUniqueViolation(err)) {
      throw new RawEventDuplicateError(event.txHash, eventIndex);
    }
    throw err;
  }
}

/** List all persisted raw events ordered by ledger for invariant checks. */
export function listRawEventIdempotencyKeys(): Array<{
  tx_hash: string;
  event_index: number;
}> {
  const rows = getPreparedStatement(
    "SELECT tx_hash, event_index FROM raw_events ORDER BY ledger, event_index",
  ).all() as Array<{ tx_hash: string; event_index: number }>;
  return rows;
}

/** Count rows sharing the same (tx_hash, event_index) — should always be 0 or 1. */
export function countRawEventsByKey(
  txHash: string,
  eventIndex: number,
): number {
  const row = getPreparedStatement(
    "SELECT COUNT(*) AS count FROM raw_events WHERE tx_hash = ? AND event_index = ?",
  ).get(txHash, eventIndex) as { count: number };
  return row.count;
}

export function ensureRawEventsSchema(db: ReturnType<typeof getDatabase>): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS raw_events (
      id TEXT PRIMARY KEY,
      tx_hash TEXT NOT NULL,
      event_index INTEGER NOT NULL,
      ledger INTEGER NOT NULL,
      type TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      indexed_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS raw_events_idempotency
      ON raw_events(tx_hash, event_index)
  `);
}

export { ensureProcessedEventsSchema } from "./eventIdLedger";

export class SqliteRawEventStore {
  insertEvent(
    event: RawEvent,
    options?: { replaceOnConflict?: boolean },
  ): InsertRawEventResult {
    return insertRawEvent(event, options);
  }

  insertEvents(
    events: RawEvent[],
    options?: { replaceOnConflict?: boolean },
  ): InsertRawEventResult[] {
    const db = getDatabase();
    const tx = db.transaction((rows: RawEvent[]) => {
      return rows.map((event) => insertRawEvent(event, options));
    });
    return tx(events);
  }

  deleteEventsAboveLedger(ledger: number): number {
    const result = getPreparedStatement(
      "DELETE FROM raw_events WHERE ledger > ?",
    ).run(ledger) as { changes: number };
    return result.changes;
  }

  getEventsByLedgerRange(
    fromLedger: number,
    toLedger: number,
  ): RawEventRow[] {
    return getPreparedStatement(
      `SELECT id, tx_hash, event_index, ledger, type, payload, indexed_at
       FROM raw_events
       WHERE ledger >= ? AND ledger <= ?
       ORDER BY ledger, event_index`,
    ).all(fromLedger, toLedger) as RawEventRow[];
  }
}

export class FileRawEventStore implements RawEventStore {
  private readonly dataDir: string;
  private readonly eventsFile: string;
  private readonly cursorFile: string;
  private readonly maxFileSize: number;
  private readonly validator: EventValidator;
  private readonly seenIds = new Map<string, true>();
  private dirEnsured: boolean = false;
  private currentSize?: number;

  constructor(
    validator: EventValidator,
    dataDir?: string,
    maxFileSize: number = 100 * 1024 * 1024 // 100MB per file
  ) {
    this.dataDir = dataDir || path.join(process.cwd(), ".data", "raw-events");
    this.eventsFile = path.join(this.dataDir, "events.jsonl");
    this.cursorFile = path.join(this.dataDir, "replay-cursor.json");
    this.maxFileSize = maxFileSize;
    this.validator = validator;
  }

  async storeEvents(events: RawEvent[]): Promise<void> {
    if (!this.dirEnsured) {
      await fs.mkdir(this.dataDir, { recursive: true });
      this.dirEnsured = true;
    }

    const sanitizedEvents: RawEvent[] = [];
    const validationErrors: string[] = [];

    for (const event of events) {
      const errors = await this.validator.validateEvent(event);
      if (errors.length > 0) {
        validationErrors.push(`Event ${event.id}: ${errors.join(", ")}`);
        continue;
      }

      const sanitized = await this.validator.sanitizeEvent(event);
      sanitizedEvents.push(sanitized);
    }

    if (validationErrors.length > 0) {
      throw new Error(`Event validation failed: ${validationErrors.join("; ")}`);
    }

    sanitizedEvents.sort((a, b) => a.ledger - b.ledger);

    const lines = sanitizedEvents.map((event) => JSON.stringify(event));
    const content = lines.join("\n") + "\n";
    const bytes = Buffer.byteLength(content, "utf8");

    let handle = await this.getAppendHandle();

    if ((this.currentSize ?? 0) + bytes > this.maxFileSize) {
      await this.rotateFileIfNeeded();
      handle = await this.getAppendHandle();
    }

    await handle.write(content, null, "utf8");
    this.currentSize = (await handle.stat()).size;

    for (const event of sanitizedEvents) {
      this.rememberEventId(event.id);
    }
  }

  private appendHandle?: fs.FileHandle;

  private async getAppendHandle(): Promise<fs.FileHandle> {
    let fileStats: Awaited<ReturnType<typeof fs.stat>> | undefined;
    try {
      fileStats = await fs.stat(this.eventsFile);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    if (this.appendHandle) {
      const handleStats = await this.appendHandle.stat();
      if (fileStats && handleStats.ino === fileStats.ino) {
        this.currentSize = Number(fileStats.size);
        return this.appendHandle;
      }
      await this.invalidateAppendHandle();
    }

    this.appendHandle = await fs.open(this.eventsFile, "a");
    this.currentSize = (await this.appendHandle.stat()).size;
    return this.appendHandle;
  }

  private rememberEventId(eventId: string | undefined): void {
    if (!eventId) {
      return;
    }

    this.seenIds.delete(eventId);
    this.seenIds.set(eventId, true);
    if (this.seenIds.size > MAX_SEEN_EVENT_IDS) {
      const oldest = this.seenIds.keys().next().value;
      if (oldest !== undefined) {
        this.seenIds.delete(oldest);
      }
    }
  }

  async hasEventId(eventId: string): Promise<boolean> {
    if (this.seenIds.has(eventId)) {
      this.rememberEventId(eventId);
      return true;
    }

    await fs.mkdir(this.dataDir, { recursive: true });

    try {
      const files = await this.listSegmentFiles();
      for (let i = files.length - 1; i >= 0; i--) {
        const file = files[i];
        try {
          const data = await fs.readFile(file, "utf8");
          const lines = data.trim().split("\n").filter((line) => line.length > 0);

          for (const line of lines) {
            try {
              const event = JSON.parse(line) as RawEvent;
              this.rememberEventId(event.id);
              if (event.id === eventId) {
                return true;
              }
            } catch {
              // Ignore malformed historical rows while scanning for idempotency.
            }
          }
        } catch (error) {
          if ((error as any).code === "ENOENT") {
            continue;
          }
          throw error;
        }
      }

      return false;
    } catch (error) {
      if ((error as any).code === "ENOENT") {
        return false;
      }
      throw error;
    }
  }

  async getEventsByLedgerRange(
    fromLedger: number,
    toLedger: number,
    limit?: number
  ): Promise<RawEvent[]> {
    await fs.mkdir(this.dataDir, { recursive: true });

    const events = (await this.readSegmentEvents())
      .filter((event) => event.ledger >= fromLedger && event.ledger <= toLedger)
      .sort(
        (a, b) =>
          a.ledger - b.ledger ||
          resolveEventIndex(a) - resolveEventIndex(b),
      );

    return limit ? events.slice(0, limit) : events;
  }

  async getEventCount(fromLedger: number, toLedger: number): Promise<number> {
    const events = await this.getEventsByLedgerRange(fromLedger, toLedger);
    return events.length;
  }

  async getLedgerBounds(): Promise<{ min: number | null; max: number | null }> {
    await fs.mkdir(this.dataDir, { recursive: true });

    const events = await this.readSegmentEvents();
    if (events.length === 0) {
      return { min: null, max: null };
    }

    let min = events[0].ledger;
    let max = events[0].ledger;
    for (let index = 1; index < events.length; index++) {
      const event = events[index];
      min = Math.min(min, event.ledger);
      max = Math.max(max, event.ledger);
    }
    return { min, max };
  }

  async deleteEventsByLedgerRange(
    fromLedger: number,
    toLedger: number
  ): Promise<number> {
    await fs.mkdir(this.dataDir, { recursive: true });

    const keptLines: string[] = [];
    const keptEvents: RawEvent[] = [];
    let deletedCount = 0;
    for (const line of await this.readSegmentLines()) {
      try {
        const event = JSON.parse(line) as RawEvent;
        if (event.ledger >= fromLedger && event.ledger <= toLedger) {
          deletedCount++;
          continue;
        }
        keptEvents.push(event);
      } catch {
        // Preserve malformed records when rewriting the remaining segments.
      }
      keptLines.push(line);
    }
    if (deletedCount > 0) {
      await this.rewriteSegmentLines(keptLines, keptEvents);
    }

    return deletedCount;
  }

  async getReplayCursor(): Promise<number | null> {
    try {
      const data = await fs.readFile(this.cursorFile, "utf8");
      const cursor = JSON.parse(data);
      return typeof cursor.ledger === "number" ? cursor.ledger : null;
    } catch (error) {
      if ((error as any).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async setReplayCursor(ledger: number): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(
      this.cursorFile,
      JSON.stringify({ ledger, updatedAt: new Date().toISOString() }),
      "utf8"
    );
  }

  async rollbackTo(cursor: number): Promise<void> {
    if (typeof cursor !== "number" || cursor < 0) {
      throw new Error("Invalid cursor for rollback");
    }
    await fs.mkdir(this.dataDir, { recursive: true });
    await this.invalidateAppendHandle();

    const all = await this.getAllEvents();
    const kept = all.filter((e) => e.ledger <= cursor);
    const eventsContent = kept.map((e) => JSON.stringify(e)).join("\n") + "\n";
    const cursorContent = JSON.stringify({ ledger: cursor, updatedAt: new Date().toISOString() });

    const eventsTmp = this.eventsFile + ".tmp";
    const cursorTmp = this.cursorFile + ".tmp";
    const eventsBak = this.eventsFile + ".bak";
    const cursorBak = this.cursorFile + ".bak";

    // Write new state to temporary files.
    await fs.writeFile(eventsTmp, eventsContent, "utf8");
    await fs.writeFile(cursorTmp, cursorContent, "utf8");

    // Determine whether original files exist, and back them up.
    const eventsExists = await this.fileExists(this.eventsFile);
    const cursorExists = await this.fileExists(this.cursorFile);

    try {
      if (eventsExists) {
        await fs.rename(this.eventsFile, eventsBak);
      }
      if (cursorExists) {
        await fs.rename(this.cursorFile, cursorBak);
      }

      // Atomically move new files into place.
      await fs.rename(eventsTmp, this.eventsFile);
      try {
        await fs.rename(cursorTmp, this.cursorFile);
      } catch (err) {
        // Try to restore events if cursor rename fails.
        await fs.rename(this.eventsFile, eventsTmp);
        if (eventsExists) await fs.rename(eventsBak, this.eventsFile);
        if (cursorExists) await fs.rename(cursorBak, this.cursorFile);
        throw err;
      }

      // Success: remove backups.
      if (eventsExists) await fs.unlink(eventsBak).catch(() => {});
      if (cursorExists) await fs.unlink(cursorBak).catch(() => {});
      const segments = await this.listSegmentFiles();
      await Promise.all(
        segments
          .filter((filePath) => filePath !== this.eventsFile)
          .map((filePath) => fs.rm(filePath, { force: true })),
      );
      this.currentSize = Buffer.byteLength(eventsContent, "utf8");
      this.seenIds.clear();
      for (const event of kept) {
        this.rememberEventId(event.id);
      }
    } catch (err) {
      // Best-effort cleanup of temp files.
      await fs.unlink(eventsTmp).catch(() => {});
      await fs.unlink(cursorTmp).catch(() => {});
      this.currentSize = undefined;
      // If backups were created but not restored, attempt restore.
      if (eventsExists && (await this.fileExists(eventsBak))) {
        await fs.rename(eventsBak, this.eventsFile).catch(() => {});
      }
      if (cursorExists && (await this.fileExists(cursorBak))) {
        await fs.rename(cursorBak, this.cursorFile).catch(() => {});
      }
      throw err;
    }
  }

  private async fileExists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async getAllEvents(): Promise<RawEvent[]> {
    await fs.mkdir(this.dataDir, { recursive: true });

    return this.readSegmentEvents();
  }

  private async readSegmentEvents(): Promise<RawEvent[]> {
    const events: RawEvent[] = [];

    for (const line of await this.readSegmentLines()) {
      try {
        events.push(JSON.parse(line) as RawEvent);
      } catch {
        continue;
      }
    }

    return events.sort(
      (a, b) =>
        a.ledger - b.ledger || resolveEventIndex(a) - resolveEventIndex(b),
    );
  }

  private async readSegmentLines(): Promise<string[]> {
    const lines: string[] = [];
    for (const filePath of await this.listSegmentFiles()) {
      try {
        const data = await fs.readFile(filePath, "utf8");
        for (const line of data.split("\n")) {
          if (line.trim().length > 0) {
            lines.push(line);
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    }
    return lines;
  }

  async replaceEvents(events: RawEvent[]): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });

    await this.rewriteEvents(events);
  }

  private async rewriteEvents(events: RawEvent[]): Promise<void> {
    const sortedEvents = [...events].sort(
      (a, b) =>
        a.ledger - b.ledger || resolveEventIndex(a) - resolveEventIndex(b),
    );
    const lines = sortedEvents.map((event) => JSON.stringify(event));
    await this.rewriteSegmentLines(lines, sortedEvents);
  }

  private async rewriteSegmentLines(
    lines: string[],
    events: RawEvent[],
  ): Promise<void> {
    const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";
    const tempFile = path.join(this.dataDir, `events.${randomUUID()}.tmp`);
    await fs.writeFile(tempFile, content, "utf8");
    try {
      await this.invalidateAppendHandle();
      await fs.rename(tempFile, this.eventsFile);
      const segments = await this.listSegmentFiles();
      await Promise.all(
        segments
          .filter((filePath) => filePath !== this.eventsFile)
          .map((filePath) => fs.rm(filePath, { force: true })),
      );
      this.currentSize = Buffer.byteLength(content, "utf8");
      this.seenIds.clear();
      for (const event of events) {
        this.rememberEventId(event.id);
      }
    } catch (error) {
      await fs.rm(tempFile, { force: true });
      this.currentSize = undefined;
      throw error;
    }
  }

  async reset(): Promise<void> {
    await this.close();
    this.seenIds.clear();
    this.dirEnsured = false;
    this.currentSize = undefined;
    try {
      await fs.rm(this.dataDir, { recursive: true, force: true });
    } catch {
      // Ignore errors during reset
    }
  }

  async close(): Promise<void> {
    await this.invalidateAppendHandle();
  }

  private async invalidateAppendHandle(): Promise<void> {
    const handle = this.appendHandle;
    if (handle) {
      await handle.close();
      this.appendHandle = undefined;
    }
  }

  private async rotateFileIfNeeded(): Promise<void> {
    await this.invalidateAppendHandle();
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const rotatedFile = path.join(
      this.dataDir,
      `events-${timestamp}-${randomUUID()}.jsonl`,
    );
    await fs.rename(this.eventsFile, rotatedFile);
    this.currentSize = 0;
  }

  private async listSegmentFiles(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.dataDir);
      return entries
        .filter((entry) => /^events(?:-.*)?\.jsonl$/.test(entry))
        .sort()
        .map((entry) => path.join(this.dataDir, entry));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }
}

// In-memory implementation for testing
export class InMemoryRawEventStore implements RawEventStore {
  private events: RawEvent[] = [];
  private cursor: number | null = null;
  private validator: EventValidator;

  constructor(validator: EventValidator) {
    this.validator = validator;
  }

  async storeEvents(events: RawEvent[]): Promise<void> {
    const sanitizedEvents: RawEvent[] = [];

    for (const event of events) {
      const errors = await this.validator.validateEvent(event);
      if (errors.length > 0) {
        throw new Error(
          `Event validation failed for ${event.id}: ${errors.join(", ")}`
        );
      }

      const sanitized = await this.validator.sanitizeEvent(event);
      const eventIndex = resolveEventIndex(sanitized);
      const duplicate = this.events.some(
        (existing) =>
          existing.txHash === sanitized.txHash &&
          resolveEventIndex(existing) === eventIndex,
      );
      if (!duplicate) {
        sanitizedEvents.push(sanitized);
      }
    }

    sanitizedEvents.sort((a, b) => a.ledger - b.ledger);
    this.events.push(...sanitizedEvents);
  }

  async hasEventId(eventId: string): Promise<boolean> {
    return this.events.some((event) => event.id === eventId);
  }

  async getEventsByLedgerRange(
    fromLedger: number,
    toLedger: number,
    limit?: number
  ): Promise<RawEvent[]> {
    const filtered = this.events
      .filter((e) => e.ledger >= fromLedger && e.ledger <= toLedger)
      .sort((a, b) => a.ledger - b.ledger);

    return limit ? filtered.slice(0, limit) : filtered;
  }

  async getEventCount(fromLedger: number, toLedger: number): Promise<number> {
    return this.events.filter(
      (e) => e.ledger >= fromLedger && e.ledger <= toLedger
    ).length;
  }

  async getLedgerBounds(): Promise<{ min: number | null; max: number | null }> {
    if (this.events.length === 0) {
      return { min: null, max: null };
    }

    const ledgers = this.events.map((e) => e.ledger);
    return { min: Math.min(...ledgers), max: Math.max(...ledgers) };
  }

  async deleteEventsByLedgerRange(
    fromLedger: number,
    toLedger: number
  ): Promise<number> {
    const originalLength = this.events.length;
    this.events = this.events.filter(
      (e) => e.ledger < fromLedger || e.ledger > toLedger
    );
    return originalLength - this.events.length;
  }

  async getReplayCursor(): Promise<number | null> {
    return this.cursor;
  }

  async setReplayCursor(ledger: number): Promise<void> {
    this.cursor = ledger;
  }

  async rollbackTo(cursor: number): Promise<void> {
    if (typeof cursor !== "number" || cursor < 0) {
      throw new Error("Invalid cursor for rollback");
    }
    this.events = this.events.filter((e) => e.ledger <= cursor);
    this.cursor = cursor;
  }

  async getAllEvents(): Promise<RawEvent[]> {
    return [...this.events].sort((a, b) => a.ledger - b.ledger);
  }

  async replaceEvents(events: RawEvent[]): Promise<void> {
    for (const event of events) {
      const eventIndex = resolveEventIndex(event);
      this.events = this.events.filter(
        (existing) =>
          !(
            existing.txHash === event.txHash &&
            resolveEventIndex(existing) === eventIndex
          ),
      );
      this.events.push(event);
    }
    this.events = [...this.events].sort((a, b) => a.ledger - b.ledger);
  }

  reset(): void {
    this.events = [];
    this.cursor = null;
  }

  getEvents(): RawEvent[] {
    return [...this.events];
  }
}
