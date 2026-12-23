/**
 * v021_tx_requests
 *
 * Author: QuickLendX Engineering
 * Created: 2026-12-23
 *
 * Creates the tx_requests table that backs the transaction relay introduced by
 * issue #3433 (POST /api/v1/tx/prepare, POST /api/v1/tx/submit,
 * GET /api/v1/tx/:hash).
 *
 * Each row stores:
 *  - The allow-listed operation name and a SHA-256 hash of its validated args.
 *  - The source (Stellar public key) that will sign the envelope.
 *  - The unsigned XDR produced by simulation and the prepared_hash used for
 *    integrity verification at submit time.
 *  - The on-chain tx hash after the envelope is submitted.
 *  - The request lifecycle status and final result / error.
 *  - TTL via expires_at (prepared rows not submitted within 5 min are swept).
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

const CREATE_TX_REQUESTS_TABLE = `
  CREATE TABLE IF NOT EXISTS tx_requests (
    id            TEXT PRIMARY KEY,
    operation     TEXT NOT NULL,
    args_hash     TEXT NOT NULL,
    source        TEXT NOT NULL,
    unsigned_xdr  TEXT NOT NULL,
    prepared_hash TEXT NOT NULL,
    tx_hash       TEXT,
    status        TEXT NOT NULL DEFAULT 'prepared'
                    CHECK(status IN ('prepared', 'submitted', 'succeeded', 'failed', 'expired')),
    simulation    TEXT NOT NULL DEFAULT '{}',
    result        TEXT,
    error         TEXT,
    expires_at    TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  )
`;

const IDX_TX_HASH = `
  CREATE INDEX IF NOT EXISTS idx_tx_requests_tx_hash
  ON tx_requests(tx_hash)
  WHERE tx_hash IS NOT NULL
`;

const IDX_STATUS = `
  CREATE INDEX IF NOT EXISTS idx_tx_requests_status
  ON tx_requests(status)
`;

const IDX_SOURCE_STATUS = `
  CREATE INDEX IF NOT EXISTS idx_tx_requests_source_status
  ON tx_requests(source, status)
`;

const IDX_EXPIRES_AT = `
  CREATE INDEX IF NOT EXISTS idx_tx_requests_expires_at
  ON tx_requests(expires_at)
  WHERE status = 'prepared'
`;

export default {
  version: 21,
  name: "tx_requests",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(CREATE_TX_REQUESTS_TABLE);
    await ctx.db.exec(IDX_TX_HASH);
    await ctx.db.exec(IDX_STATUS);
    await ctx.db.exec(IDX_SOURCE_STATUS);
    await ctx.db.exec(IDX_EXPIRES_AT);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_tx_requests_expires_at");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_tx_requests_source_status");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_tx_requests_status");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_tx_requests_tx_hash");
    await ctx.db.exec("DROP TABLE IF EXISTS tx_requests");
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    const existing = await ctx.db.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='tx_requests'"
    );
    if (existing) {
      warnings.push("Table tx_requests already exists — migration is idempotent.");
    }
    return warnings;
  },
} satisfies MigrationDefinition;
