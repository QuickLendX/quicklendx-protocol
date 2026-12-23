/**
 * v021_disputes
 *
 * Persists disputes, evidence uploads, and responses for the dispute API.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

export default {
  version: 21,
  name: "disputes",
  authoredAt: "2026-12-22",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS disputes (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL,
        initiator TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        response_deadline INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        contract_dispute_id TEXT,
        source TEXT NOT NULL DEFAULT 'api'
      )
    `);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_disputes_invoice_id ON disputes(invoice_id)`);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status)`);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_disputes_created_at ON disputes(created_at)`);

    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS dispute_evidence (
        id TEXT PRIMARY KEY,
        dispute_id TEXT NOT NULL,
        uploader TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY(dispute_id) REFERENCES disputes(id)
      )
    `);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_dispute_evidence_dispute_id ON dispute_evidence(dispute_id)`);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_dispute_evidence_sha256 ON dispute_evidence(sha256)`);

    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS dispute_responses (
        id TEXT PRIMARY KEY,
        dispute_id TEXT NOT NULL,
        responder TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY(dispute_id) REFERENCES disputes(id)
      )
    `);
    await ctx.db.exec(`CREATE INDEX IF NOT EXISTS idx_dispute_responses_dispute_id ON dispute_responses(dispute_id)`);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_dispute_responses_dispute_id");
    await ctx.db.exec("DROP TABLE IF EXISTS dispute_responses");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_dispute_evidence_sha256");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_dispute_evidence_dispute_id");
    await ctx.db.exec("DROP TABLE IF EXISTS dispute_evidence");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_disputes_created_at");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_disputes_status");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_disputes_invoice_id");
    await ctx.db.exec("DROP TABLE IF EXISTS disputes");
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    for (const table of ["disputes", "dispute_evidence", "dispute_responses"]) {
      const existing = await ctx.db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name = '${table}'`
      );
      if (existing) warnings.push(`Table ${table} already exists — migration is idempotent.`);
    }
    return warnings;
  },
} satisfies MigrationDefinition;
