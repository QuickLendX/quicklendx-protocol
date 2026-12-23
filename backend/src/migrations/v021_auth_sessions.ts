/**
 * v021_auth_sessions
 *
 * Author: QuickLendX Engineering
 * Created: 2026-12-22
 *
 * Wallet sign-in challenges (single-use nonces bound to address + domain) and
 * signed sessions with hashed rotating refresh tokens.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

export default {
  version: 21,
  name: "auth_sessions",
  authoredAt: "2026-12-22",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS auth_challenges (
        nonce TEXT PRIMARY KEY,
        address TEXT NOT NULL,
        domain TEXT NOT NULL,
        message TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      )
    `);
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires_at
        ON auth_challenges(expires_at)
    `);
    await ctx.db.exec(`
      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        address TEXT NOT NULL,
        refresh_token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        refresh_expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_address
        ON auth_sessions(address)
    `);
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at
        ON auth_sessions(expires_at)
    `);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_auth_sessions_expires_at");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_auth_sessions_address");
    await ctx.db.exec("DROP TABLE IF EXISTS auth_sessions");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_auth_challenges_expires_at");
    await ctx.db.exec("DROP TABLE IF EXISTS auth_challenges");
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    const existing = await ctx.db.get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('auth_challenges', 'auth_sessions') LIMIT 1"
    );
    if (existing) {
      warnings.push("Auth session tables already exist — migration is idempotent.");
    }
    return warnings;
  },
} satisfies MigrationDefinition;
