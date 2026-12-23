/**
 * v021_bid_snapshots
 *
 * Author: QuickLendX Engineering
 * Created: 2026-12-23
 *
 * Creates the best_bids and top_bids_snapshots tables in SQLite so
 * SnapshotService no longer depends on Postgres or the unused schema.sql.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

const CREATE_BEST_BIDS_TABLE = `
  CREATE TABLE IF NOT EXISTS best_bids (
    invoice_id TEXT PRIMARY KEY,
    bid_id TEXT NOT NULL,
    investor TEXT NOT NULL,
    bid_amount TEXT NOT NULL,
    expected_return TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    expiration_timestamp INTEGER NOT NULL,
    block_timestamp INTEGER NOT NULL,
    transaction_sequence INTEGER NOT NULL,
    ledger_index INTEGER NOT NULL,
    last_updated INTEGER NOT NULL
  )
`;

const CREATE_TOP_BIDS_SNAPSHOTS_TABLE = `
  CREATE TABLE IF NOT EXISTS top_bids_snapshots (
    invoice_id TEXT PRIMARY KEY,
    top_bids TEXT NOT NULL,
    last_updated INTEGER NOT NULL
  )
`;

const CREATE_BEST_BIDS_BID_ID_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_best_bids_bid_id
  ON best_bids(bid_id)
`;

const CREATE_BEST_BIDS_LAST_UPDATED_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_best_bids_last_updated
  ON best_bids(last_updated)
`;

const CREATE_TOP_BIDS_LAST_UPDATED_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_top_bids_snapshots_last_updated
  ON top_bids_snapshots(last_updated)
`;

export default {
  version: 21,
  name: "bid_snapshots",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(CREATE_BEST_BIDS_TABLE);
    await ctx.db.exec(CREATE_TOP_BIDS_SNAPSHOTS_TABLE);
    await ctx.db.exec(CREATE_BEST_BIDS_BID_ID_INDEX);
    await ctx.db.exec(CREATE_BEST_BIDS_LAST_UPDATED_INDEX);
    await ctx.db.exec(CREATE_TOP_BIDS_LAST_UPDATED_INDEX);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_top_bids_snapshots_last_updated");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_best_bids_last_updated");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_best_bids_bid_id");
    await ctx.db.exec("DROP TABLE IF EXISTS top_bids_snapshots");
    await ctx.db.exec("DROP TABLE IF EXISTS best_bids");
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    for (const table of ["best_bids", "top_bids_snapshots"]) {
      const existing = await ctx.db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name = '${table}'`
      );
      if (existing) {
        warnings.push(`Table ${table} already exists — migration is idempotent.`);
      }
    }
    return warnings;
  },
} satisfies MigrationDefinition;
