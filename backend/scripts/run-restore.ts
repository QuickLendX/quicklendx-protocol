/**
 * Tiny ESM entry-point for the restore-archived-events CLI.
 *
 * This file is intentionally separate from restore-archived-events.ts so
 * that the library module can be imported by Jest's CJS transform without
 * encountering import.meta (an ESM-only syntax).
 *
 * Usage (via npm):
 *   npm run events:restore -- --start 2026-04-01 --end 2026-04-30
 */
import { pathToFileURL } from "node:url";
import { runRestoreCli } from "./restore-archived-events.js";

// Only run when invoked directly, not when imported.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runRestoreCli().then((code) => process.exit(code));
}
