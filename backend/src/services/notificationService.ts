import nodemailer, { Transporter } from 'nodemailer';
import { ulid } from 'ulid';
import { getDatabase, getPreparedStatement } from '../lib/database';
import { CircuitBreaker } from '../lib/circuitBreaker';
import {
  NotificationEvent,
  NotificationType,
  UserNotificationPreferences,
  NotificationTemplate,
} from '../types/contract';
import { config } from '../config';
import { NotificationDedupCache } from './notificationDedupCache';
import { auditService } from './auditService';
import { alertRouter, Severity } from './alertRouter';
import {
  computeUnsubscribeToken,
  sign,
  verify,
  markTokenUsed,
  emailHash,
} from './notificationTokens';
import { Clock } from './clock';

// Map NotificationType enum values to the notify_* column names
const PREF_COLUMN: Record<NotificationType, string> = {
  [NotificationType.InvoiceFunded]: 'notify_invoice_funded',
  [NotificationType.PaymentReceived]: 'notify_payment_received',
  [NotificationType.DisputeOpened]: 'notify_dispute_opened',
  [NotificationType.DisputeResolved]: 'notify_dispute_resolved',
};

export class NotificationService {
  private static instance: NotificationService;
  private transporter: Transporter;
  private dedupCache: NotificationDedupCache;
  private circuitBreaker: CircuitBreaker;

  // pendingEmails Map removed - pending changes are now persisted in
  // the pending_email_changes SQLite table (v021 migration, #3558).

  private constructor() {
    this.dedupCache = new NotificationDedupCache(
      config.MAX_NOTIFICATION_DEDUP_ENTRIES,
      config.NOTIFICATION_DEDUP_TTL_MS,
    );
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: false,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    this.circuitBreaker = new CircuitBreaker({
      retries: 3,
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      failureThreshold: 5,
      resetTimeoutMs: 30000,
      maxConcurrency: 50,
    });
  }

  public static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService();
    }
    return NotificationService.instance;
  }

  // ---------------------------------------------------------------------------
  // Idempotency helpers (durable, survives restarts)
  // ---------------------------------------------------------------------------

  /**
   * Returns true if a notification row already exists for (event_id, user_id)
   * with status 'sent'. A 'failed' row is retryable.
   */
  private isNotificationSent(eventId: string, userId: string): boolean {
    const row = getPreparedStatement(
      "SELECT status FROM notifications WHERE event_id = ? AND user_id = ? LIMIT 1"
    ).get(eventId, userId) as { status: string } | undefined;
    return row?.status === 'sent';
  }

  /**
   * Insert a 'pending' row (idempotent via INSERT OR IGNORE).
   * Returns the row id that was inserted or already existed.
   */
  private insertPending(eventId: string, userId: string, type: NotificationType): string {
    const id = ulid();
    const now = new Date().toISOString();
    getPreparedStatement(`
      INSERT OR IGNORE INTO notifications
        (id, event_id, user_id, notification_type, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, eventId, userId, type, now, now);

    // Return the actual id (may differ if row already existed)
    const row = getPreparedStatement(
      "SELECT id FROM notifications WHERE event_id = ? AND user_id = ?"
    ).get(eventId, userId) as { id: string };
    return row.id;
  }

  private claimForSending(rowId: string): string | null {
    const now = new Date();
    const claimedAt = now.toISOString();
    const staleBefore = new Date(
      now.getTime() - config.NOTIFICATION_CLAIM_LEASE_MS,
    ).toISOString();
    const result = getPreparedStatement(`
      UPDATE notifications
      SET status = 'sending', claimed_at = ?, smtp_error = NULL, updated_at = ?
      WHERE id = ?
        AND (
          status IN ('pending', 'failed')
          OR (status = 'sending' AND claimed_at < ?)
        )
    `).run(claimedAt, claimedAt, rowId, staleBefore);

    return result.changes === 1 ? claimedAt : null;
  }

  private markSent(rowId: string, claimedAt?: string): boolean {
    const updatedAt = new Date().toISOString();
    if (claimedAt) {
      const result = getPreparedStatement(`
        UPDATE notifications
        SET status = 'sent', claimed_at = NULL, smtp_error = NULL, updated_at = ?
        WHERE id = ? AND status = 'sending' AND claimed_at = ?
      `).run(updatedAt, rowId, claimedAt);
      return result.changes === 1;
    }

    const result = getPreparedStatement(`
      UPDATE notifications
      SET status = 'sent', claimed_at = NULL, smtp_error = NULL, updated_at = ?
      WHERE id = ? AND status IN ('pending', 'failed')
    `).run(updatedAt, rowId);
    return result.changes === 1;
  }

  private markFailed(rowId: string, error: string, claimedAt: string): void {
    // Truncate error to avoid storing full stack traces / PII
    const safeError = error.slice(0, 500);
    getPreparedStatement(
      `UPDATE notifications
       SET status = 'failed', claimed_at = NULL, smtp_error = ?, updated_at = ?
       WHERE id = ? AND status = 'sending' AND claimed_at = ?`
    ).run(safeError, new Date().toISOString(), rowId, claimedAt);
  }

  // ---------------------------------------------------------------------------
  // Preferences (persisted, replaces mock)
  // ---------------------------------------------------------------------------

  private getUserPreferences(userId: string): UserNotificationPreferences | null {
    const row = getPreparedStatement(
      "SELECT * FROM user_notification_preferences WHERE user_id = ?"
    ).get(userId) as Record<string, any> | undefined;

    if (!row) return null;

    return {
      email_enabled: row.email_enabled === 1,
      email_address: row.email_address ?? undefined,
      notifications: {
        [NotificationType.InvoiceFunded]: row.notify_invoice_funded === 1,
        [NotificationType.PaymentReceived]: row.notify_payment_received === 1,
        [NotificationType.DisputeOpened]: row.notify_dispute_opened === 1,
        [NotificationType.DisputeResolved]: row.notify_dispute_resolved === 1,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Email template (unchanged logic, kept private)
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Pending email change helpers (SQLite-backed, #3558)
  // ---------------------------------------------------------------------------

  /**
   * Ensure the pending_email_changes table exists before first use.
   * The authoritative creation is in v021_pending_email_changes; this guard
   * keeps the service functional in test environments that build the schema
   * in-memory without running migrations.
   */
  private ensurePendingEmailTable(): void {
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS pending_email_changes (
        user_id    TEXT PRIMARY KEY,
        email      TEXT NOT NULL,
        email_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pending_email_changes_expires_at
        ON pending_email_changes(expires_at);
    `);
  }

  /**
   * Request an email change.
   *
   * Persists the pending address (and its normalised hash) to SQLite and
   * returns a 24h HMAC single-use verification token.  The token payload
   * includes a binding derived from the normalised address so a token issued
   * for address A cannot activate address B, even if B is requested later and
   * overwrites the pending record.
   *
   * Expired pending rows for other users are pruned on each call to prevent
   * unbounded growth.
   */
  public requestEmailChange(
    userId: string,
    newEmail: string,
    clockOrNow: Clock | number = Date.now()
  ): { verificationToken: string; expiresAt: number } {
    this.ensurePendingEmailTable();
    const now = typeof clockOrNow === 'number' ? clockOrNow : clockOrNow.now();
    const expiresAt = now + 24 * 60 * 60 * 1000;
    const binding = emailHash(newEmail);
    const token = sign(userId, 'verify_email', expiresAt, undefined, binding);

    // Prune expired rows before inserting to keep the table bounded.
    getPreparedStatement(
      'DELETE FROM pending_email_changes WHERE expires_at < ?'
    ).run(now);

    // Upsert: a new request for the same user replaces the previous one.
    getPreparedStatement(`
      INSERT INTO pending_email_changes (user_id, email, email_hash, expires_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        email      = excluded.email,
        email_hash = excluded.email_hash,
        expires_at = excluded.expires_at
    `).run(userId, newEmail, binding, expiresAt);

    return { verificationToken: token, expiresAt };
  }

  public getPendingEmail(userId: string): string | undefined {
    this.ensurePendingEmailTable();
    const row = getPreparedStatement(
      'SELECT email FROM pending_email_changes WHERE user_id = ? LIMIT 1'
    ).get(userId) as { email: string } | undefined;
    return row?.email;
  }

  public clearPendingEmail(userId: string): void {
    this.ensurePendingEmailTable();
    getPreparedStatement(
      'DELETE FROM pending_email_changes WHERE user_id = ?'
    ).run(userId);
  }

  /**
   * Verifies the token and activates the pending email address.
   *
   * The token must have been signed with the hash of exactly the address
   * stored in pending_email_changes.  This check is performed via the
   * `binding` parameter of `verify`, so a token issued for address A cannot
   * activate address B even if B was requested later.
   */
  public verifyAndActivateEmail(
    userId: string,
    token: string,
    clockOrNow: Clock | number = Date.now()
  ): { success: boolean; error?: string; status: number } {
    this.ensurePendingEmailTable();
    const now = typeof clockOrNow === 'number' ? clockOrNow : clockOrNow.now();

    // Load pending record first so we can supply the binding to verify().
    const row = getPreparedStatement(
      'SELECT email, email_hash, expires_at FROM pending_email_changes WHERE user_id = ? LIMIT 1'
    ).get(userId) as { email: string; email_hash: string; expires_at: number } | undefined;

    if (!row) {
      return { success: false, error: 'NO_PENDING_EMAIL', status: 400 };
    }

    // Reject the token if the pending record itself has expired.
    if (now > row.expires_at) {
      getPreparedStatement(
        'DELETE FROM pending_email_changes WHERE user_id = ?'
      ).run(userId);
      return { success: false, error: 'NO_PENDING_EMAIL', status: 400 };
    }

    // Verify with the address binding: a token for address A is rejected
    // when the pending record now holds address B.
    const res = verify(userId, 'verify_email', token, clockOrNow, undefined, row.email_hash);
    if (!res.valid) {
      return { success: false, error: res.error, status: res.status };
    }

    // Activate: mark token used (with its expiry so the row can be pruned),
    // update the stored email address, and remove the pending record.
    markTokenUsed(token, row.expires_at);
    this.updateUserPreferences(userId, { email_address: row.email });
    getPreparedStatement(
      'DELETE FROM pending_email_changes WHERE user_id = ?'
    ).run(userId);

    return { success: true, status: 200 };
  }

  public getEmailTemplate(event: NotificationEvent): NotificationTemplate {
    const baseUrl = process.env.FRONTEND_URL || 'https://quicklendx.com';
    const unsubToken = computeUnsubscribeToken(event.user_id);
    const unsubUrl = `${baseUrl}/api/v1/notifications/unsubscribe/${event.user_id}?token=${unsubToken}`;
    const unsubHtml = `<p><a href="${unsubUrl}">Unsubscribe</a></p>`;
    const unsubText = `\nUnsubscribe: ${unsubUrl}`;

    switch (event.type) {
      case NotificationType.InvoiceFunded:
        return {
          subject: 'Your Invoice Has Been Funded - QuickLendX',
          html: `<p>Invoice ${event.invoice_id} funded for ${event.amount} XLM.</p><a href="${baseUrl}/invoices/${event.invoice_id}">View Invoice</a>${unsubHtml}`,
          text: `Invoice ${event.invoice_id} funded for ${event.amount} XLM.\n${baseUrl}/invoices/${event.invoice_id}${unsubText}`,
        };
      case NotificationType.PaymentReceived:
        return {
          subject: 'Payment Received - QuickLendX',
          html: `<p>Payment of ${event.amount} XLM received for invoice ${event.invoice_id}.</p><a href="${baseUrl}/invoices/${event.invoice_id}">View Invoice</a>${unsubHtml}`,
          text: `Payment of ${event.amount} XLM received for invoice ${event.invoice_id}.\n${baseUrl}/invoices/${event.invoice_id}${unsubText}`,
        };
      case NotificationType.DisputeOpened:
        return {
          subject: 'Dispute Opened - QuickLendX',
          html: `<p>A dispute has been opened for invoice ${event.invoice_id}.</p><a href="${baseUrl}/invoices/${event.invoice_id}">View Dispute</a>${unsubHtml}`,
          text: `A dispute has been opened for invoice ${event.invoice_id}.\n${baseUrl}/invoices/${event.invoice_id}${unsubText}`,
        };
      case NotificationType.DisputeResolved:
        return {
          subject: 'Dispute Resolved - QuickLendX',
          html: `<p>The dispute for invoice ${event.invoice_id} has been resolved.</p><a href="${baseUrl}/invoices/${event.invoice_id}">View Resolution</a>${unsubHtml}`,
          text: `The dispute for invoice ${event.invoice_id} has been resolved.\n${baseUrl}/invoices/${event.invoice_id}${unsubText}`,
        };
      default:
        return {
          subject: 'QuickLendX Notification',
          html: `<p>You have a new notification.</p>${unsubHtml}`,
          text: `You have a new notification.${unsubText}`,
        };
    }
  }

  private async sendEmail(to: string, template: NotificationTemplate): Promise<void> {
    await this.transporter.sendMail({
      from: process.env.FROM_EMAIL || 'noreply@quicklendx.com',
      to,
      subject: template.subject,
      text: template.text,
      html: template.html,
    });
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Process a notification event with durable idempotency.
   *
   * Idempotency key: (event.id, event.user_id)
   * - If a 'sent' row exists ? skip (already delivered).
   * - If a 'failed' row exists ? retry.
   * - If a 'sending' claim is active - skip; expired claims are retryable.
   * - If no row exists ? insert 'pending', attempt send, update to 'sent'/'failed'.
   */
  public async processNotification(event: NotificationEvent): Promise<void> {
    const cacheKey = `${event.id}:${event.user_id}`;

    // Ultra-fast path: in-memory dedup cache (avoids DB hit entirely)
    if (this.dedupCache.has(cacheKey)) {
      return;
    }

    // Fast-path: already delivered (durable DB check)
    if (this.isNotificationSent(event.id, event.user_id)) {
      this.dedupCache.add(cacheKey);
      return;
    }

    const rowId = this.insertPending(event.id, event.user_id, event.type);

    const preferences = this.getUserPreferences(event.user_id);
    if (!preferences || !preferences.email_enabled || !preferences.email_address) {
      // No preferences row or email disabled - treat as opted-out, mark sent to avoid retry spam
      this.markSent(rowId);
      this.dedupCache.add(cacheKey);
      return;
    }

    if (!preferences.notifications[event.type]) {
      // Notification type disabled for this user
      this.markSent(rowId);
      this.dedupCache.add(cacheKey);
      return;
    }

    const template = this.getEmailTemplate(event);
    const claimedAt = this.claimForSending(rowId);
    if (!claimedAt) {
      return;
    }

    try {
      await this.circuitBreaker.execute(async () => {
        await this.sendEmail(preferences.email_address as string, template);
      });
      if (this.markSent(rowId, claimedAt)) {
        this.dedupCache.add(cacheKey);
      }
    } catch (error: any) {
      this.markFailed(rowId, error?.message ?? String(error), claimedAt);
      
      auditService.append({
        actor: "system",
        operation: "NOTIFICATION_DELIVERY_FAILED",
        params: {
          eventId: event.id,
          userId: event.user_id,
          error: error?.message ?? String(error),
        },
        redactedParams: {
          eventId: event.id,
          userId: event.user_id,
          error: error?.message ?? String(error),
        },
        ip: "127.0.0.1",
        userAgent: "system-notification",
        effect: "circuit_breaker_mark_failed",
        success: false,
        errorMessage: error?.message ?? String(error),
      });

      await alertRouter.routeAlert(
        `notification-drop-${event.id}`,
        Severity.HIGH,
        `Permanent notification drop for event ${event.id}: ${error?.message ?? String(error)}`
      ).catch(() => {});

      throw error;
    }
  }

  /**
   * Upsert user notification preferences.
   */
  public updateUserPreferences(
    userId: string,
    preferences: Partial<UserNotificationPreferences>
  ): void {
    const db = getDatabase();
    const now = new Date().toISOString();

    const existing = getPreparedStatement(
      "SELECT user_id FROM user_notification_preferences WHERE user_id = ?"
    ).get(userId);

    if (!existing) {
      getPreparedStatement(`
        INSERT INTO user_notification_preferences
          (user_id, email_enabled, email_address,
           notify_invoice_funded, notify_payment_received,
           notify_dispute_opened, notify_dispute_resolved, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        preferences.email_enabled !== false ? 1 : 0,
        preferences.email_address ?? null,
        preferences.notifications?.[NotificationType.InvoiceFunded] !== false ? 1 : 0,
        preferences.notifications?.[NotificationType.PaymentReceived] !== false ? 1 : 0,
        preferences.notifications?.[NotificationType.DisputeOpened] !== false ? 1 : 0,
        preferences.notifications?.[NotificationType.DisputeResolved] !== false ? 1 : 0,
        now,
      );
    } else {
      const sets: string[] = ['updated_at = ?'];
      const params: unknown[] = [now];

      if (preferences.email_enabled !== undefined) {
        sets.push('email_enabled = ?');
        params.push(preferences.email_enabled ? 1 : 0);
      }
      if (preferences.email_address !== undefined) {
        sets.push('email_address = ?');
        params.push(preferences.email_address);
      }
      if (preferences.notifications) {
        const n = preferences.notifications;
        if (n[NotificationType.InvoiceFunded] !== undefined) {
          sets.push('notify_invoice_funded = ?');
          params.push(n[NotificationType.InvoiceFunded] ? 1 : 0);
        }
        if (n[NotificationType.PaymentReceived] !== undefined) {
          sets.push('notify_payment_received = ?');
          params.push(n[NotificationType.PaymentReceived] ? 1 : 0);
        }
        if (n[NotificationType.DisputeOpened] !== undefined) {
          sets.push('notify_dispute_opened = ?');
          params.push(n[NotificationType.DisputeOpened] ? 1 : 0);
        }
        if (n[NotificationType.DisputeResolved] !== undefined) {
          sets.push('notify_dispute_resolved = ?');
          params.push(n[NotificationType.DisputeResolved] ? 1 : 0);
        }
      }

      params.push(userId);
      db.prepare(
        `UPDATE user_notification_preferences SET ${sets.join(', ')} WHERE user_id = ?`
      ).run(...params);
    }
  }

  /**
   * Retrieve persisted preferences for a user (returns null if not found).
   */
  public getUserPreferencesPublic(userId: string): UserNotificationPreferences | null {
    return this.getUserPreferences(userId);
  }

  /**
   * Close the SMTP transport during graceful shutdown so in-flight sends
   * complete and no new ones start.
   */
  public closeTransport(): void {
    this.transporter.close();
  }
}

export const notificationService = NotificationService.getInstance();
