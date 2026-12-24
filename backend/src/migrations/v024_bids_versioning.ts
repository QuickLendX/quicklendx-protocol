/**
 * v024_bids_versioning
 *
 * Author: QuickLendX Engineering
 * Created: 2026-12-23
 *
 * The `bids` table (v007) predates the VersionedRecord columns that the rest of
 * the indexer writes (`contract_version`, `event_schema_version`, `indexed_at`),
 * so `BidStore.rowToBid` had to fabricate them. This migration adds the columns
 * with defaults that are truthful for existing rows (protocol version 1, event
 * schema version 1) and leaves `indexed_at` nullable: rows written before this
 * migration were never stamped by the indexer, and inventing a timestamp for
 * them would be a lie in the data, not just the UI.
 *
 * It also adds `idx_bids_ranking_order`, a covering index for the ranked-bid
 * queries: `(invoice_id, status)` is the equality filter, and the remaining
 * columns are the deterministic tiebreakers the ORDER BY uses. The leading
 * ranking key, `expected_return - bid_amount`, is an arithmetic expression, so
 * SQLite cannot index it directly; the index still removes the scan and the
 * sort on ties, which is the only part of the ordering an index can serve.
 *
 * Rollback: forward-only baseline (matches v017); ALTER TABLE DROP COLUMN is
 * only available on SQLite 3.35+ and is not needed for a forward-only deploy.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

const VERSIONED_COLUMNS: ReadonlyArray<{ name: string; ddl: string }> = [
  {
    name: "contract_version",
    ddl: "ALTER TABLE bids ADD COLUMN contract_version INTEGER NOT NULL DEFAULT 1",
  },
  {
    name: "event_schema_version",
    ddl: "ALTER TABLE bids ADD COLUMN event_schema_version INTEGER NOT NULL DEFAULT 1",
  },
  {
    name: "indexed_at",
    ddl: "ALTER TABLE bids ADD COLUMN indexed_at TEXT",
  },
];

const RANKING_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_bids_ranking_order ON bids(
    invoice_id,
    status,
    expected_return DESC,
    bid_amount DESC,
    timestamp DESC,
    bid_id ASC
  );
`;

async function columnExists(ctx: MigrationContext, column: string): Promise<boolean> {
  const row = await ctx.db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM pragma_table_info('bids') WHERE name = ?",
    [column]
  );
  return Number(row?.count ?? 0) > 0;
}

export default {
  version: 24,
  name: "bids_versioning",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    // ADD COLUMN is not re-runnable in SQLite, so guard on the live schema.
    for (const column of VERSIONED_COLUMNS) {
      if (await columnExists(ctx, column.name)) {
        continue;
      }
      await ctx.db.exec(column.ddl);
    }

    await ctx.db.exec(RANKING_INDEX);
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    for (const column of VERSIONED_COLUMNS) {
      if (!(await columnExists(ctx, column.name))) {
        warnings.push(`bids.${column.name} is missing`);
      }
    }
    return warnings;
  },
} satisfies MigrationDefinition;
