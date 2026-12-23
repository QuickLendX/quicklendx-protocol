/**
 * v021_pending_email_changes
 *
 * Author: QuickLendX Engineering
 * Created: 2026-12-01
 *
 * Replaces two unbounded in-memory data structures with durable, expiring
 * SQLite tables (fixes #3558):
 *
 *   pending_email_changes  - replaces NotificationService.pendingEmails Map.
 *     Keyed by user_id; stores the requested address, its normalised SHA-256
 *     hash (used as the token binding), and the UTC expiry unix-ms timestamp.
 *
 *   used_notification_tokens  - replaces the process-local usedTokens Set in
 *     notificationTokens.ts.  Keyed by the SHA-256 hex-digest of the raw token
 *     string; also carries expires_at so rows can be pruned once the
 *     underlying token's validity window has closed.
 *
 * Both tables store expires_at so a single periodic prune pass can sweep
 * both tables in one statement without needing per-row TTL logic in
 * application code.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

const CREATE_PENDING_EMAIL_CHANGES = `
  CREATE TABLE IF NOT EXISTS pending_email_changes (
    user_id    TEXT PRIMARY KEY,
    email      TEXT NOT NULL,
    email_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )
`;

const CREATE_USED_NOTIFICATION_TOKENS = `
  CREATE TABLE IF NOT EXISTS used_notification_tokens (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  )
`;

const CREATE_PENDING_EXPIRES_IDX = `
  CREATE INDEX IF NOT EXISTS idx_pending_email_changes_expires_at
  ON pending_email_changes(expires_at)
`;

const CREATE_USED_EXPIRES_IDX = `
  CREATE INDEX IF NOT EXISTS idx_used_notification_tokens_expires_at
  ON used_notification_tokens(expires_at)
`;

export default {
  version: 21,
  name: "pending_email_changes",
  authoredAt: "2026-12-01",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(CREATE_PENDING_EMAIL_CHANGES);
    await ctx.db.exec(CREATE_USED_NOTIFICATION_TOKENS);
    await ctx.db.exec(CREATE_PENDING_EXPIRES_IDX);
    await ctx.db.exec(CREATE_USED_EXPIRES_IDX);
  },
  down: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec("DROP INDEX IF EXISTS idx_used_notification_tokens_expires_at");
    await ctx.db.exec("DROP INDEX IF EXISTS idx_pending_email_changes_expires_at");
    await ctx.db.exec("DROP TABLE IF EXISTS used_notification_tokens");
    await ctx.db.exec("DROP TABLE IF EXISTS pending_email_changes");
  },
  validate: async (ctx: MigrationContext): Promise<string[]> => {
    const warnings: string[] = [];
    for (const table of ["pending_email_changes", "used_notification_tokens"]) {
      const existing = await ctx.db.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
        table
      );
      if (existing) {
        warnings.push(`Table ${table} already exists - migration is idempotent.`);
      }
    }
    return warnings;
  },
} satisfies MigrationDefinition;
