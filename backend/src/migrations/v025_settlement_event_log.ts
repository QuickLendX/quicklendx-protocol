/**
 * v025_settlement_event_log
 *
 * Preserves settlement creation event IDs and records transition events
 * separately for idempotent replay.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

export default {
  version: 25,
  name: "settlement_event_log",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("ALTER TABLE settlements ADD COLUMN last_event_id TEXT");
    await ctx.db.exec(`
      CREATE TABLE settlement_events (
        settlement_id TEXT NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL UNIQUE,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        at TEXT NOT NULL
      )
    `);
    await ctx.db.exec(`
      CREATE INDEX idx_settlement_events_settlement_id
      ON settlement_events(settlement_id)
    `);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_settlement_events_settlement_id");
    await ctx.db.exec("DROP TABLE IF EXISTS settlement_events");
    await ctx.db.exec("ALTER TABLE settlements DROP COLUMN last_event_id");
  },
} satisfies MigrationDefinition;
