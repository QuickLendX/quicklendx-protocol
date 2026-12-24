import path from "path";
import { promises as fs } from "fs";
import * as zlib from "zlib";
import { createHash } from "crypto";
import { config } from "../src/config";
import { FileRawEventStore } from "../src/services/rawEventStore";
import { DefaultEventValidator } from "../src/services/eventValidator";
import { RawEvent } from "../src/types/replay";

export async function restoreArchivedEvents(options: {
  start: string;
  end: string;
  archiveDir?: string;
  rawEventStore?: any;
}): Promise<number> {
  const startDate = new Date(options.start);
  const endDate = new Date(options.end);

  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    throw new Error("Invalid start or end date format.");
  }

  const archiveDir = options.archiveDir ?? config.ARCHIVE_DIR;
  const store = options.rawEventStore ?? new FileRawEventStore(new DefaultEventValidator());

  let files: string[] = [];
  try {
    files = await fs.readdir(archiveDir);
  } catch (error) {
    if ((error as any).code === "ENOENT") {
      return 0;
    }
    throw error;
  }

  // Get existing event IDs to ensure idempotency
  const existingEvents = await store.getAllEvents();
  const existingIds = new Set(existingEvents.map((e: any) => e.id));

  let totalRestored = 0;

  // Process archives in a stable order so failures surface deterministically.
  files.sort();

  for (const fileName of files) {
    const match = fileName.match(/^raw-events-(\d{4}-\d{2})\.jsonl\.gz$/);
    if (!match) continue;

    const filePath = path.join(archiveDir, fileName);
    const checksumPath = `${filePath}.sha256`;
    let expectedChecksum: string;
    try {
      expectedChecksum = (await fs.readFile(checksumPath, "utf8")).trim();
    } catch (err) {
      throw new Error(`Checksum file missing for ${filePath}`);
    }

    const fileBuffer = await fs.readFile(filePath);
    const actualChecksum = createHash("sha256").update(fileBuffer).digest("hex");
    if (actualChecksum !== expectedChecksum) {
      throw new Error(`Checksum verification failed for ${filePath}`);
    }

    let decompressed: Buffer;
    try {
      decompressed = await new Promise<Buffer>((resolve, reject) => {
        zlib.gunzip(fileBuffer, (err, result) => {
          if (err) reject(err);
          else resolve(result);
        });
      });
    } catch (err: any) {
      throw new Error(`Failed to decompress ${filePath}: ${err.message}`);
    }

    const text = decompressed.toString("utf8");
    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    const parsedEvents: RawEvent[] = [];
    for (const line of lines) {
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch (err: any) {
        throw new Error(`Failed to parse JSON line from ${filePath}: ${err.message}`);
      }
      if (
        record === null ||
        typeof record !== "object" ||
        Array.isArray(record) ||
        typeof (record as { id?: unknown }).id !== "string" ||
        (record as { id: string }).id.length === 0
      ) {
        throw new Error(
          `Failed to parse JSON line from ${filePath}: expected an event object with a non-empty id`
        );
      }
      parsedEvents.push(record as RawEvent);
    }

    const eventsToRestore = parsedEvents.filter((e) => {
      const eventDate = new Date(e.indexedAt);
      return eventDate >= startDate && eventDate <= endDate;
    });

    // Deduplicate against already-persisted events and against events staged
    // earlier in this run, so re-running a restore never duplicates rows.
    const newEvents = eventsToRestore.filter((e) => {
      if (existingIds.has(e.id)) return false;
      existingIds.add(e.id);
      return true;
    });
    if (newEvents.length > 0) {
      await store.storeEvents(newEvents);
      totalRestored += newEvents.length;
    }
  }

  return totalRestored;
}

/**
 * Parse CLI arguments (--start, --end, --archive-dir) using node:util parseArgs,
 * which is ESM-safe and requires no extra dependencies.
 *
 * Returns an exit code: 0 on success, 1 on runtime error, 2 on bad arguments.
 */
export async function runRestoreCli(
  argv: string[] = process.argv.slice(2),
): Promise<number> {
  const { parseArgs } = await import("node:util");

  let values: { start?: string; end?: string; "archive-dir"?: string };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        start: { type: "string" },
        end: { type: "string" },
        "archive-dir": { type: "string" },
      },
      strict: true,
    }));
  } catch (err) {
    console.error(
      "Usage: npm run events:restore -- --start <date> --end <date> [--archive-dir <path>]",
    );
    console.error((err as Error).message);
    return 2;
  }

  if (!values.start) {
    console.error("Error: --start is required");
    return 2;
  }
  if (!values.end) {
    console.error("Error: --end is required");
    return 2;
  }

  // Validate dates before hitting the filesystem.
  if (isNaN(Date.parse(values.start))) {
    console.error(`Error: --start "${values.start}" is not a valid date`);
    return 2;
  }
  if (isNaN(Date.parse(values.end))) {
    console.error(`Error: --end "${values.end}" is not a valid date`);
    return 2;
  }

  try {
    const count = await restoreArchivedEvents({
      start: values.start,
      end: values.end,
      archiveDir: values["archive-dir"],
    });
    console.log(`Successfully restored ${count} raw events.`);
    return 0;
  } catch (error) {
    console.error("Restoration failed:", (error as Error).message);
    return 1;
  }
}

// ESM-safe entry-point guard.
// We use a separate entry file (scripts/run-restore.ts) so that this module
// stays importable from Jest's CJS transform without hitting import.meta.
// See also: package.json "events:restore" script.
