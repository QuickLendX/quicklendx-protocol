import { describe, expect, it, beforeEach, afterEach } from "@jest/globals";
import Database from "better-sqlite3";
import v006CreateInvoices from "../migrations/v006_create_invoices_table";
import v007CreateBids from "../migrations/v007_create_bids";
import v021BidSnapshots from "../migrations/v021_bid_snapshots";
import { SnapshotService } from "../services/snapshotService";
import type { BidEvent } from "../types/snapshot";
import type { MigrationContext } from "../lib/migrations/types";

function createMigrationContext(db: Database.Database): MigrationContext {
  return {
    db: {
      exec: async (sql: string) => {
        db.exec(sql);
      },
      get: async <T = unknown>(sql: string, params: unknown[] = []) =>
        db.prepare(sql).get(...params) as T | undefined,
      all: async <T = unknown>(sql: string, params: unknown[] = []) =>
        db.prepare(sql).all(...params) as T[],
      run: async (sql: string, params: unknown[] = []) => {
        const res = db.prepare(sql).run(...params);
        return { changes: res.changes, lastInsertRowid: res.lastInsertRowid };
      },
    } as any,
    logger: {
      info: () => {},
      warn: () => {},
      error: () => {},
    } as any,
  };
}

function makeBidEvent(overrides: Partial<BidEvent> = {}): BidEvent {
  return {
    event_type: "BidPlaced",
    bid_id: "bid-1",
    invoice_id: "inv-1",
    investor: "GINVESTOR1",
    bid_amount: "1000000",
    expected_return: "1050000",
    timestamp: 1_700_000_000,
    expiration_timestamp: 1_700_086_400,
    block_timestamp: 1_700_000_000,
    transaction_sequence: 1,
    ledger_index: 100,
    ...overrides,
  };
}

function insertInvoice(db: Database.Database, invoiceId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO invoices (
      id, business, amount, currency, due_date, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    invoiceId,
    "GBUSINESS1",
    "5000000",
    "USDC",
    1_700_500_000,
    "Verified",
    1_700_000_000,
    1_700_000_000,
  );
}

function insertPersistedBid(
  db: Database.Database,
  bid: {
    bid_id: string;
    invoice_id: string;
    investor: string;
    bid_amount: string;
    expected_return: string;
    timestamp: number;
    status?: string;
    expiration_timestamp?: number;
  },
): void {
  insertInvoice(db, bid.invoice_id);
  db.prepare(
    `INSERT INTO bids (
      bid_id, invoice_id, investor, bid_amount, expected_return,
      timestamp, status, expiration_timestamp, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    bid.bid_id,
    bid.invoice_id,
    bid.investor,
    bid.bid_amount,
    bid.expected_return,
    bid.timestamp,
    bid.status ?? "Placed",
    bid.expiration_timestamp ?? bid.timestamp + 86_400,
    bid.investor,
  );
}

describe("SnapshotService (SQLite)", () => {
  let db: Database.Database;

  beforeEach(async () => {
    db = new Database(":memory:");
    const ctx = createMigrationContext(db);
    await v006CreateInvoices.up(ctx);
    await v007CreateBids.up(ctx);
    await v021BidSnapshots.up(ctx);
  });

  afterEach(() => {
    db.close();
  });

  it("persists best bid and top bids on place, outbid, and withdraw", async () => {
    const first = makeBidEvent({
      bid_id: "bid-1",
      investor: "GINVESTOR1",
      bid_amount: "1000000",
      timestamp: 1000,
      block_timestamp: 1000,
    });
    await SnapshotService.processBidEvent(first, db);

    let best = await SnapshotService.getBestBid("inv-1", db);
    let top = await SnapshotService.getTopBids("inv-1", db);
    expect(best?.bid_id).toBe("bid-1");
    expect(best?.bid_amount).toBe("1000000");
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({ bid_id: "bid-1", rank: 1 });

    // Outbid with higher amount
    const second = makeBidEvent({
      bid_id: "bid-2",
      investor: "GINVESTOR2",
      bid_amount: "2500000",
      expected_return: "2600000",
      timestamp: 1010,
      block_timestamp: 1010,
      transaction_sequence: 2,
      ledger_index: 101,
    });
    await SnapshotService.processBidEvent(second, db);

    best = await SnapshotService.getBestBid("inv-1", db);
    top = await SnapshotService.getTopBids("inv-1", db);
    expect(best?.bid_id).toBe("bid-2");
    expect(best?.bid_amount).toBe("2500000");
    expect(top.map((b) => [b.bid_id, b.rank])).toEqual([
      ["bid-2", 1],
      ["bid-1", 2],
    ]);

    // Withdraw top bid -> promotes runner-up
    await SnapshotService.processBidEvent(
      makeBidEvent({
        event_type: "BidWithdrawn",
        bid_id: "bid-2",
      }),
      db,
    );

    best = await SnapshotService.getBestBid("inv-1", db);
    top = await SnapshotService.getTopBids("inv-1", db);
    expect(best?.bid_id).toBe("bid-1");
    expect(top.map((b) => [b.bid_id, b.rank])).toEqual([["bid-1", 1]]);

    // Withdraw remaining bid -> clears snapshots
    await SnapshotService.processBidEvent(
      makeBidEvent({
        event_type: "BidWithdrawn",
        bid_id: "bid-1",
      }),
      db,
    );

    expect(await SnapshotService.getBestBid("inv-1", db)).toBeNull();
    expect(await SnapshotService.getTopBids("inv-1", db)).toEqual([]);
  });

  it("rebuilds snapshots from persisted active bids and validates accurately", async () => {
    insertPersistedBid(db, {
      bid_id: "bid-low",
      invoice_id: "inv-rebuild",
      investor: "GINVESTOR1",
      bid_amount: "1000000",
      expected_return: "1050000",
      timestamp: 2000,
    });
    insertPersistedBid(db, {
      bid_id: "bid-high",
      invoice_id: "inv-rebuild",
      investor: "GINVESTOR2",
      bid_amount: "3000000",
      expected_return: "3100000",
      timestamp: 2010,
    });
    insertPersistedBid(db, {
      bid_id: "bid-withdrawn",
      invoice_id: "inv-rebuild",
      investor: "GINVESTOR3",
      bid_amount: "9000000",
      expected_return: "9500000",
      timestamp: 2020,
      status: "Withdrawn",
    });

    // Before rebuild, snapshots are missing -> invalid
    expect(await SnapshotService.validateSnapshot("inv-rebuild", db)).toBe(false);

    await SnapshotService.rebuildSnapshot("inv-rebuild", db);

    const best = await SnapshotService.getBestBid("inv-rebuild", db);
    const top = await SnapshotService.getTopBids("inv-rebuild", db);
    expect(best?.bid_id).toBe("bid-high");
    expect(top.map((b) => [b.bid_id, b.rank])).toEqual([
      ["bid-high", 1],
      ["bid-low", 2],
    ]);
    expect(await SnapshotService.validateSnapshot("inv-rebuild", db)).toBe(true);

    // Tamper with stored snapshot -> validateSnapshot detects drift
    db.prepare("UPDATE best_bids SET bid_amount = '9999999' WHERE invoice_id = ?").run(
      "inv-rebuild",
    );
    expect(await SnapshotService.validateSnapshot("inv-rebuild", db)).toBe(false);

    // Rebuild fixes drift
    await SnapshotService.rebuildSnapshot("inv-rebuild", db);
    expect(await SnapshotService.validateSnapshot("inv-rebuild", db)).toBe(true);
  });

  it("round-trips retention records through SQLite", async () => {
    await SnapshotService.processBidEvent(makeBidEvent({ invoice_id: "inv-ret" }), db);
    const records = await SnapshotService.getAllRetentionRecords(db);
    expect(records).toHaveLength(2);
    const topRecord = records.find((r) => r.table === "top_bids_snapshots");
    expect(Array.isArray(topRecord?.payload.top_bids)).toBe(true);

    await SnapshotService.replaceRetentionRecords(records, db);
    const reloaded = await SnapshotService.getAllRetentionRecords(db);
    expect(reloaded).toHaveLength(2);
    expect(await SnapshotService.getBestBid("inv-ret", db)).not.toBeNull();
    expect(await SnapshotService.getTopBids("inv-ret", db)).toHaveLength(1);
  });
});
