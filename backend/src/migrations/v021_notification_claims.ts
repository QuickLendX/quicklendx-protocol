/**
 * v021_notification_claims
 *
 * Adds durable, leased claims for notification delivery so concurrent workers
 * cannot send the same notification simultaneously.
 */

import type { MigrationDefinition, MigrationContext } from "../lib/migrations/types";

export default {
  version: 21,
  name: "notification_claims",
  authoredAt: "2026-12-23",
  author: "QuickLendX Engineering",
  up: async (ctx: MigrationContext): Promise<void> => {
    await ctx.db.exec(`
      CREATE TABLE notifications_new (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        notification_type TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','sending','sent','failed')),
        smtp_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        claimed_at TEXT,
        UNIQUE(event_id, user_id)
      )
    `);

    await ctx.db.exec(`
      INSERT INTO notifications_new
        (id, event_id, user_id, notification_type, status, smtp_error,
         created_at, updated_at, claimed_at)
      SELECT id, event_id, user_id, notification_type, status, smtp_error,
             created_at, updated_at, NULL
      FROM notifications
    `);

    await ctx.db.exec("DROP TABLE notifications");
    await ctx.db.exec("ALTER TABLE notifications_new RENAME TO notifications");
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_notifications_event ON notifications(event_id)
    `);
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)
    `);
    await ctx.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status)
    `);
  },
} satisfies MigrationDefinition;
