import type Database from "better-sqlite3";
import {
  projectInvoiceTransition,
  projectInvoiceUpload,
} from "./invoiceProjector";
import { projectBidPlaced, projectBidTransition } from "./bidProjector";
import { projectDispute } from "./disputeProjector";
import { projectPaymentRecorded, projectSettlementStart, projectSettlementTerminal } from "./settlementProjector";
import type { ProjectionContext, ProjectionEvent, Projector } from "./types";
import { stringField } from "./types";

const registry = new Map<string, Projector>();

function register(projector: Projector, ...eventTypes: string[]): void {
  for (const type of eventTypes) registry.set(type, projector);
}

const invoiceUpload: Projector = projectInvoiceUpload;
const invoiceVerified: Projector = (context) => projectInvoiceTransition(context, "Verified");
const invoiceFunded: Projector = (context) => {
  projectInvoiceTransition(context, "Funded");
  projectSettlementStart(context);
};
const invoicePaid: Projector = (context) => {
  projectInvoiceTransition(context, "Paid");
  projectSettlementTerminal(context, "Paid");
};
const invoiceDefaulted: Projector = (context) => {
  projectInvoiceTransition(context, "Defaulted");
  projectSettlementTerminal(context, "Defaulted");
};
const invoiceCancelled: Projector = (context) => projectInvoiceTransition(context, "Cancelled");
const bidPlaced: Projector = projectBidPlaced;
const bidAccepted: Projector = (context) => {
  projectBidTransition(context, "Accepted");
  projectSettlementStart(context);
  if (getStatus(context.db, context.invoiceId) === "Verified") {
    projectInvoiceTransition(context, "Funded");
  }
};
const disputeCreated: Projector = (context) => projectDispute(context, "Disputed");
const disputeReview: Projector = (context) => projectDispute(context, "UnderReview");
const disputeResolved: Projector = (context) => projectDispute(context, "Resolved");
const settlementPaid: Projector = (context) => {
  projectSettlementTerminal(context, "Paid");
  const status = getStatus(context.db, context.invoiceId);
  if (status === "Funded") projectInvoiceTransition(context, "Paid");
};
const settlementDefaulted: Projector = (context) => {
  projectSettlementTerminal(context, "Defaulted");
  const status = getStatus(context.db, context.invoiceId);
  if (status === "Funded") projectInvoiceTransition(context, "Defaulted");
};

register(invoiceUpload, "InvoiceCreated", "InvoiceUploaded", "invoice_uploaded", "invoice_created");
register(invoiceVerified, "InvoiceVerified", "invoice_verified");
register(invoiceFunded, "InvoiceFunded", "invoice_funded", "EscrowCreated", "FundsLocked", "escrow_created");
register(invoicePaid, "InvoiceSettled", "InvoiceSettledFinal", "invoice_settled", "invoice_settled_final");
register(invoiceDefaulted, "InvoiceDefaulted", "invoice_defaulted");
register(invoiceCancelled, "InvoiceCancelled", "invoice_cancelled");
register(bidPlaced, "BidPlaced", "bid_placed");
register(bidAccepted, "BidAccepted", "bid_accepted");
register((context) => projectBidTransition(context, "Withdrawn"), "BidWithdrawn", "bid_withdrawn");
register((context) => projectBidTransition(context, "Cancelled"), "BidCancelled", "bid_cancelled");
register((context) => projectBidTransition(context, "Expired"), "BidExpired", "bid_expired");
register(disputeCreated, "DisputeCreated", "DisputeOpened", "dispute_created");
register(disputeReview, "DisputeUnderReview", "dispute_under_review");
register(disputeResolved, "DisputeResolved", "dispute_resolved");
register((context) => projectSettlementStart(context), "EscrowHeld", "escrow_held");
register((context) => projectSettlementTerminal(context, "Paid"), "EscrowReleased", "escrow_released");
register((context) => projectSettlementTerminal(context, "Defaulted"), "EscrowRefunded", "escrow_refunded");
register(projectPaymentRecorded, "PaymentRecorded", "payment_recorded");
register(settlementPaid, "SettlementCompleted", "settlement_completed");
register(settlementDefaulted, "SettlementDefaulted", "settlement_defaulted");

function getStatus(db: ReturnType<typeof Database>, invoiceId: string): string | undefined {
  return (db.prepare("SELECT status FROM invoices WHERE id = ?").get(invoiceId) as { status: string } | undefined)?.status;
}

export function ensureProjectionSchema(db: ReturnType<typeof Database>): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, business TEXT NOT NULL, amount TEXT NOT NULL,
      currency TEXT NOT NULL, due_date INTEGER NOT NULL, status TEXT NOT NULL,
      description TEXT NOT NULL, category TEXT NOT NULL, tags TEXT NOT NULL,
      metadata TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      contract_version INTEGER NOT NULL, event_schema_version INTEGER NOT NULL,
      indexed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bids (
      bid_id VARCHAR(66) PRIMARY KEY, invoice_id VARCHAR(66) NOT NULL,
      investor VARCHAR(56) NOT NULL, bid_amount VARCHAR(32) NOT NULL,
      expected_return VARCHAR(32) NOT NULL, timestamp BIGINT NOT NULL,
      status VARCHAR(20) NOT NULL CHECK(status IN ('Placed','Withdrawn','Accepted','Expired','Cancelled')),
      expiration_timestamp BIGINT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_by VARCHAR(56) NOT NULL,
      contract_version INTEGER NOT NULL DEFAULT 1,
      event_schema_version INTEGER NOT NULL DEFAULT 1,
      indexed_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (invoice_id) REFERENCES invoices(id)
    );
    CREATE INDEX IF NOT EXISTS idx_bids_invoice_id ON bids(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_bids_investor ON bids(investor);
    CREATE INDEX IF NOT EXISTS idx_bids_invoice_status ON bids(invoice_id, status);
    CREATE TABLE IF NOT EXISTS settlements (
      id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, amount TEXT NOT NULL,
      payer TEXT NOT NULL, recipient TEXT NOT NULL, timestamp INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Pending','Processing','Paid','Defaulted')),
      contract_version INTEGER NOT NULL DEFAULT 1,
      event_schema_version INTEGER NOT NULL DEFAULT 1, indexed_at TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, event_id TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS idx_settlements_invoice ON settlements(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_settlements_status ON settlements(status);
    CREATE TABLE IF NOT EXISTS projection_state (
      name TEXT PRIMARY KEY,
      last_projected_ledger INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS projection_events (
      tx_hash TEXT NOT NULL,
      event_index INTEGER NOT NULL,
      ledger INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      projected_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (tx_hash, event_index)
    );
    CREATE TABLE IF NOT EXISTS projection_quarantine (
      tx_hash TEXT NOT NULL,
      event_index INTEGER NOT NULL,
      ledger INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      payload TEXT NOT NULL,
      quarantined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (tx_hash, event_index)
    );
    CREATE INDEX IF NOT EXISTS idx_projection_quarantine_ledger ON projection_quarantine(ledger, event_index);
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
    );
    CREATE INDEX IF NOT EXISTS idx_projected_disputes_invoice ON projected_disputes(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_projected_disputes_status ON projected_disputes(status);
  `);
  const bidColumns = db.prepare("PRAGMA table_info(bids)").all() as Array<{ name: string }>;
  const bidColumnNames = new Set(bidColumns.map((column) => column.name));
  if (!bidColumnNames.has("contract_version")) {
    db.exec("ALTER TABLE bids ADD COLUMN contract_version INTEGER NOT NULL DEFAULT 1");
  }
  if (!bidColumnNames.has("event_schema_version")) {
    db.exec("ALTER TABLE bids ADD COLUMN event_schema_version INTEGER NOT NULL DEFAULT 1");
  }
  if (!bidColumnNames.has("indexed_at")) {
    db.exec("ALTER TABLE bids ADD COLUMN indexed_at TEXT NOT NULL DEFAULT ''");
  }
}

export function projectEvent(db: ReturnType<typeof Database>, event: ProjectionEvent): void {
  ensureProjectionSchema(db);
  const seen = db.prepare("SELECT 1 FROM projection_events WHERE tx_hash = ? AND event_index = ?")
    .get(event.txHash, event.eventIndex);
  if (seen) return;

  const payload = event.payload ?? {};
  const invoiceId = stringField(payload, "invoice_id", "id");
  const projector = registry.get(event.type);

  try {
    if (projector) {
      if (!invoiceId) throw new Error(`Missing required projection field: invoice_id`);
      const payloadTimestamp = payload.timestamp;
      const timestamp = typeof payloadTimestamp === "number"
        ? payloadTimestamp
        : typeof payloadTimestamp === "string" && Number.isFinite(Number(payloadTimestamp))
          ? Number(payloadTimestamp)
          : event.timestamp ?? Math.floor(Date.now() / 1000);
      db.exec("SAVEPOINT projection_event");
      projector({ db, event, payload, invoiceId, timestamp });
      db.exec("RELEASE SAVEPOINT projection_event");
    }
    db.prepare("DELETE FROM projection_quarantine WHERE tx_hash = ? AND event_index = ?")
      .run(event.txHash, event.eventIndex);
  } catch (error) {
    try {
      db.exec("ROLLBACK TO SAVEPOINT projection_event");
      db.exec("RELEASE SAVEPOINT projection_event");
    } catch {
      // No savepoint was created for non-projecting/invalid events.
    }
    const reason = error instanceof Error ? error.message : String(error);
    db.prepare(`
      INSERT INTO projection_quarantine (tx_hash, event_index, ledger, event_type, reason, payload)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(tx_hash, event_index) DO UPDATE SET
        ledger = excluded.ledger, event_type = excluded.event_type,
        reason = excluded.reason, payload = excluded.payload,
        quarantined_at = datetime('now')
    `).run(event.txHash, event.eventIndex, event.ledger, event.type, reason, JSON.stringify(payload));
    console.error(`Projection quarantined ${event.type} ${event.txHash}:${event.eventIndex}: ${reason}`);
    void import("../alertRouter").then(({ alertRouter }) =>
      alertRouter.routeAlert(
        `projection-quarantine:${event.txHash}:${event.eventIndex}`,
        "HIGH" as never,
        `Read-model projection quarantined ${event.type} at ledger ${event.ledger}: ${reason}`,
      ),
    ).catch((alertError) => console.error("Projection quarantine alert failed", alertError));
  }

  db.prepare("INSERT INTO projection_events (tx_hash, event_index, ledger, event_type) VALUES (?, ?, ?, ?)")
    .run(event.txHash, event.eventIndex, event.ledger, event.type);
  db.prepare(`
    INSERT INTO projection_state (name, last_projected_ledger, updated_at)
    VALUES ('read_models', ?, datetime('now'))
    ON CONFLICT(name) DO UPDATE SET
      last_projected_ledger = MAX(projection_state.last_projected_ledger, excluded.last_projected_ledger),
      updated_at = excluded.updated_at
  `).run(event.ledger);
}

export function rebuildProjectionTables(db: ReturnType<typeof Database>): number {
  ensureProjectionSchema(db);
  db.exec("DELETE FROM bids; DELETE FROM settlements; DELETE FROM projected_disputes; DELETE FROM invoices; DELETE FROM projection_events; DELETE FROM projection_quarantine; DELETE FROM projection_state;");
  const rows = db.prepare(`
    SELECT id, tx_hash, event_index, ledger, type, payload, indexed_at
    FROM raw_events ORDER BY ledger ASC, event_index ASC, tx_hash ASC
  `).all() as Array<{ id: string; tx_hash: string; event_index: number; ledger: number; type: string; payload: string; indexed_at: string }>;
  for (const row of rows) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload || "{}") as Record<string, unknown>;
    } catch {
      payload = {};
    }
    projectEvent(db, {
      id: row.id,
      txHash: row.tx_hash,
      eventIndex: row.event_index,
      ledger: row.ledger,
      type: row.type,
      payload,
      timestamp: Math.floor(Date.parse(row.indexed_at) / 1000) || undefined,
    });
  }
  return rows.length;
}

export function rebuildProjections(db: ReturnType<typeof Database>): number {
  const rebuild = db.transaction(() => rebuildProjectionTables(db));
  return rebuild();
}

export const projectionEventTypes = [...registry.keys()];
