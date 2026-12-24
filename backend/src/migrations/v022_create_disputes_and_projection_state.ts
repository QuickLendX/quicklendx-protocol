import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

export default {
  version: 22,
  name: "create_disputes_and_projection_state",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    const bidColumns = await ctx.db.exec("PRAGMA table_info(bids)") as Array<{ name: string }>;
    const bidColumnNames = new Set(bidColumns.map((column) => column.name));
    if (!bidColumnNames.has("contract_version")) {
      await ctx.db.exec("ALTER TABLE bids ADD COLUMN contract_version INTEGER NOT NULL DEFAULT 1");
    }
    if (!bidColumnNames.has("event_schema_version")) {
      await ctx.db.exec("ALTER TABLE bids ADD COLUMN event_schema_version INTEGER NOT NULL DEFAULT 1");
    }
    if (!bidColumnNames.has("indexed_at")) {
      await ctx.db.exec("ALTER TABLE bids ADD COLUMN indexed_at TEXT NOT NULL DEFAULT ''");
    }
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS projected_disputes (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL UNIQUE,
        initiator TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK(status IN ('Disputed','UnderReview','Resolved')),
        created_at INTEGER NOT NULL,
        resolved_at INTEGER,
        reviewed_by TEXT,
        resolved_by TEXT,
        resolution TEXT,
        contract_version INTEGER NOT NULL DEFAULT 1,
        event_schema_version INTEGER NOT NULL DEFAULT 1,
        indexed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    await ctx.db.exec("CREATE INDEX IF NOT EXISTS idx_projected_disputes_invoice ON projected_disputes(invoice_id)");
    await ctx.db.exec("CREATE INDEX IF NOT EXISTS idx_projected_disputes_status ON projected_disputes(status)");
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS projection_state (
        name TEXT PRIMARY KEY,
        last_projected_ledger INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS projection_events (
        tx_hash TEXT NOT NULL,
        event_index INTEGER NOT NULL,
        ledger INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        projected_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (tx_hash, event_index)
      )
    `);
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS projection_quarantine (
        tx_hash TEXT NOT NULL,
        event_index INTEGER NOT NULL,
        ledger INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        reason TEXT NOT NULL,
        payload TEXT NOT NULL,
        quarantined_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (tx_hash, event_index)
      )
    `);
    await ctx.db.exec("CREATE INDEX IF NOT EXISTS idx_projection_quarantine_ledger ON projection_quarantine(ledger, event_index)");
  },
} satisfies MigrationDefinition;
