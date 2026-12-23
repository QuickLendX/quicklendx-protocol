/**
 * SQLite-backed SeedStore used by `npm run seed`.
 *
 * Persists the seed's invoices and bids into the migrated `invoices` (v006)
 * and `bids` (v007) tables via the shared connection in `src/lib/database.ts`.
 * Users have no table in the schema, so `createUsers` is a documented no-op
 * (enable SEED_DEBUG=1 to log the skip).
 */

import { getDatabase } from "../lib/database";
import { isDatabaseInitialized } from "../lib/migrations/runner";
import { BidStatus, InvoiceCategory, InvoiceStatus } from "../types/contract";
import type { Bid, Invoice, SeedStore, User } from "../../seed";
import { SeedError } from "../../seed";

const SEED_DAYS_IN_SECONDS = 30 * 24 * 60 * 60;

const INVOICE_STATUS: Record<Invoice["status"], InvoiceStatus> = {
  PENDING: InvoiceStatus.Pending,
  VERIFIED: InvoiceStatus.Verified,
  FUNDED: InvoiceStatus.Funded,
  PAID: InvoiceStatus.Paid,
  CANCELLED: InvoiceStatus.Cancelled,
};

const INVOICE_CATEGORY: Record<Invoice["category"], string> = {
  SERVICES: InvoiceCategory.Services,
  GOODS: "Goods",
};

const BID_STATUS: Record<Bid["status"], BidStatus> = {
  PLACED: BidStatus.Placed,
  ACCEPTED: BidStatus.Accepted,
  // The seed domain calls a rejected bid "REJECTED"; v007 only allows the
  // contract enum values, so a rejected bid is stored as terminal Cancelled.
  REJECTED: BidStatus.Cancelled,
  CANCELLED: BidStatus.Cancelled,
};

function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export class SqliteSeedStore implements SeedStore {
  private inTransaction = false;

  async transaction<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.inTransaction) {
      throw new SeedError("VALIDATION_FAILED", "nested transactions are not supported", {
        phase: "committing",
      });
    }

    const db = getDatabase();
    if (!(await isDatabaseInitialized())) {
      throw new SeedError(
        "DATABASE_NOT_INITIALIZED",
        "Database is not initialized. Run `npm run migrate` before running the seed.",
        { phase: "committing" }
      );
    }

    this.inTransaction = true;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Preserve the original failure; the transaction may already be gone.
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  async deleteAllBids(): Promise<void> {
    getDatabase().prepare("DELETE FROM bids").run();
  }

  async deleteAllInvoices(): Promise<void> {
    getDatabase().prepare("DELETE FROM invoices").run();
  }

  async deleteAllUsers(): Promise<void> {
    // No users table exists in the backend schema.
  }

  async createUsers(users: User[]): Promise<void> {
    // No users table exists in the backend schema; skip rather than fail.
    if (users.length > 0 && process.env.SEED_DEBUG === "1") {
      console.debug(`[seed] skipping ${users.length} user row(s): no users table exists`);
    }
  }

  async createInvoices(invoices: Invoice[]): Promise<void> {
    if (invoices.length === 0) return;
    const db = getDatabase();
    const insert = db.prepare(`
      INSERT INTO invoices (
        id, business, amount, currency, due_date, status, description, category, tags, metadata,
        created_at, updated_at, contract_version, event_schema_version, indexed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const indexedAt = new Date().toISOString();

    for (const invoice of invoices) {
      const createdAt = toUnixSeconds(invoice.dueDate) - SEED_DAYS_IN_SECONDS;
      insert.run(
        invoice.id,
        invoice.ownerId,
        String(invoice.amount),
        invoice.currency,
        toUnixSeconds(invoice.dueDate),
        INVOICE_STATUS[invoice.status],
        invoice.description,
        INVOICE_CATEGORY[invoice.category],
        JSON.stringify([]),
        JSON.stringify({}),
        createdAt,
        createdAt,
        1,
        1,
        indexedAt
      );
    }
  }

  async createBids(bids: Bid[]): Promise<void> {
    if (bids.length === 0) return;
    const db = getDatabase();
    const insert = db.prepare(`
      INSERT INTO bids (
        bid_id, invoice_id, investor, bid_amount, expected_return,
        timestamp, status, expiration_timestamp, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const bid of bids) {
      const timestamp = toUnixSeconds(bid.createdAt);
      insert.run(
        bid.id,
        bid.invoiceId,
        bid.investorId,
        String(bid.bidAmount),
        String(bid.expectedReturn),
        timestamp,
        BID_STATUS[bid.status],
        timestamp + SEED_DAYS_IN_SECONDS,
        bid.investorId
      );
    }
  }
}
