/**
 * BidStore on SQLite (issue #3565).
 *
 * Exercises the storage port directly against a throwaway SQLite file: the
 * validation ordering, the typed `BidStoreError` codes, the versioning columns
 * added by v021, and the keyset pagination that replaced the pg cursor.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { BidStatus, InvoiceStatus } from "../types/contract";
import type { MigrationContext } from "../lib/migrations/types";
import type { BidStoreError as BidStoreErrorType } from "../errors/bid-store-error";

/**
 * The database path is read from `config` when this module graph is first
 * imported, so the test DB has to be in place before anything pulls in
 * `lib/database`. Every module that touches the connection is therefore
 * required after `DATABASE_PATH` points at the throwaway file.
 */
type BidStoreService = typeof import("../services/bidStore")["bidStore"];
type DatabaseModule = typeof import("../lib/database");
type PaginationModule = typeof import("../utils/pagination");

const TEST_DB_DIR = path.resolve(__dirname, "../../.data");
const TEST_DB_PATH = path.join(TEST_DB_DIR, `test-bid-store-${crypto.randomUUID()}.db`);
const ORIGINAL_DATABASE_PATH = process.env.DATABASE_PATH;

let getDatabase: DatabaseModule["getDatabase"];
let closeDatabase: DatabaseModule["closeDatabase"];
let bidStore: BidStoreService;
let BidStoreError: typeof BidStoreErrorType;
let PaginationError: PaginationModule["PaginationError"];
let decodeCursor: PaginationModule["decodeCursor"];
let bidsVersioning: typeof import("../migrations/v021_bids_versioning").default;

const VERIFIED_INVOICE = "0x" + "a".repeat(64);
const PENDING_INVOICE = "0x" + "b".repeat(64);
const VERIFIED_INVOICE_2 = "0x" + "e".repeat(64);
const FUNDED_INVOICE = "0x" + "c".repeat(64);
const MISSING_INVOICE = "0x" + "d".repeat(64);
const INVESTOR_A = "G" + "A".repeat(55);
const INVESTOR_B = "G" + "B".repeat(55);
const EXPIRATION = 2_000_000_000;

function migrationContext(db: ReturnType<typeof getDatabase>): MigrationContext {
  const context: MigrationContext = {
    db: {
      exec: async (sql) => {
        db.exec(sql);
        return [];
      },
      get: async <T>(sql: string, params?: unknown[]) =>
        db.prepare(sql).get(...((params ?? []) as never[])) as T | undefined,
      run: async (sql, params) => {
        const result = db.prepare(sql).run(...((params ?? []) as never[]));
        return {
          lastInsertRowId: Number(result.lastInsertRowid),
          changes: result.changes,
        };
      },
      transaction: (fn) => fn(context.db),
    },
    env: process.env,
    isProduction: false,
    isTest: true,
  };
  return context;
}

function bidInput(overrides: Partial<Parameters<typeof bidStore.createBid>[0]> = {}) {
  return {
    invoice_id: VERIFIED_INVOICE,
    bid_amount: "100",
    expected_return: "110",
    expiration_timestamp: EXPIRATION,
    bid_id: "0x" + crypto.randomBytes(32).toString("hex"),
    investor: INVESTOR_A,
    timestamp: 1_700_000_000,
    created_by: INVESTOR_A,
    ...overrides,
  };
}

async function expectBidStoreError(
  promise: Promise<unknown>,
  code: BidStoreErrorType["code"]
): Promise<BidStoreErrorType> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err
  );
  expect(error).toBeInstanceOf(BidStoreError);
  const typed = error as BidStoreErrorType;
  expect(typed.code).toBe(code);
  return typed;
}

beforeAll(async () => {
  fs.mkdirSync(TEST_DB_DIR, { recursive: true });
  process.env.DATABASE_PATH = TEST_DB_PATH;

  // Reload the module graph so `config.DATABASE_PATH` picks up the throwaway
  // file instead of the shared `.data/dev.db` the other suites use.
  jest.resetModules();
  ({ getDatabase, closeDatabase } = require("../lib/database") as DatabaseModule);
  ({ bidStore } = require("../services/bidStore") as typeof import("../services/bidStore"));
  ({ BidStoreError } = require("../errors/bid-store-error") as typeof import("../errors/bid-store-error"));
  ({ PaginationError, decodeCursor } = require("../utils/pagination") as PaginationModule);
  bidsVersioning = (
    require("../migrations/v021_bids_versioning") as typeof import("../migrations/v021_bids_versioning")
  ).default;

  const db = getDatabase();
  db.exec(`
    CREATE TABLE invoices (
      id TEXT PRIMARY KEY,
      business TEXT NOT NULL,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      due_date INTEGER NOT NULL,
      status TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      tags TEXT NOT NULL,
      metadata TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      contract_version INTEGER NOT NULL DEFAULT 1,
      event_schema_version INTEGER NOT NULL DEFAULT 1,
      indexed_at TEXT
    );
    CREATE TABLE bids (
      bid_id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      investor TEXT NOT NULL,
      bid_amount TEXT NOT NULL,
      expected_return TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      status TEXT NOT NULL,
      expiration_timestamp INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_by TEXT NOT NULL
    );
  `);

  const context = migrationContext(db);
  await bidsVersioning.up(context);

  const insertInvoice = db.prepare(
    `INSERT INTO invoices (
      id, business, amount, currency, due_date, status, description, category,
      tags, metadata, created_at, updated_at
    ) VALUES (?, ?, '1000', 'USDC', 1, ?, 'invoice', 'Services', '[]', '{}', 1, 1)`
  );
  insertInvoice.run(VERIFIED_INVOICE, INVESTOR_A, InvoiceStatus.Verified);
  insertInvoice.run(VERIFIED_INVOICE_2, INVESTOR_A, InvoiceStatus.Verified);
  insertInvoice.run(PENDING_INVOICE, INVESTOR_A, InvoiceStatus.Pending);
  insertInvoice.run(FUNDED_INVOICE, INVESTOR_A, InvoiceStatus.Funded);
});

afterAll(() => {
  closeDatabase();
  if (ORIGINAL_DATABASE_PATH === undefined) {
    delete process.env.DATABASE_PATH;
  } else {
    process.env.DATABASE_PATH = ORIGINAL_DATABASE_PATH;
  }
  try {
    fs.rmSync(TEST_DB_PATH, { force: true });
  } catch {
    // best effort: a locked temp file must not fail the suite
  }
});

beforeEach(() => {
  getDatabase().exec("DELETE FROM bids");
});

describe("v021_bids_versioning", () => {
  it("adds the versioning columns and the ranking index", () => {
    const db = getDatabase();
    const columns = db
      .prepare("SELECT name FROM pragma_table_info('bids')")
      .all() as Array<{ name: string }>;
    const names = columns.map((column) => column.name);

    expect(names).toEqual(
      expect.arrayContaining(["contract_version", "event_schema_version", "indexed_at"])
    );

    const indexes = db
      .prepare("SELECT name FROM pragma_index_list('bids')")
      .all() as Array<{ name: string }>;
    expect(indexes.map((index) => index.name)).toContain("idx_bids_ranking_order");
  });

  it("defaults pre-existing rows to contract version 1 without inventing indexed_at", () => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO bids (
        bid_id, invoice_id, investor, bid_amount, expected_return, timestamp,
        status, expiration_timestamp, created_by
      ) VALUES ('legacy', ?, ?, '10', '11', 1, ?, 2, ?)`
    ).run(VERIFIED_INVOICE, INVESTOR_B, BidStatus.Placed, INVESTOR_B);

    const row = db
      .prepare("SELECT contract_version, event_schema_version, indexed_at FROM bids WHERE bid_id = 'legacy'")
      .get() as {
      contract_version: number;
      event_schema_version: number;
      indexed_at: string | null;
    };

    expect(row.contract_version).toBe(1);
    expect(row.event_schema_version).toBe(1);
    expect(row.indexed_at).toBeNull();
  });

  it("is idempotent and validates cleanly when re-run", async () => {
    const context = migrationContext(getDatabase());
    await expect(bidsVersioning.up(context)).resolves.toBeUndefined();
    await expect(bidsVersioning.validate!(context)).resolves.toEqual([]);
  });
});

describe("createBid validation", () => {
  it("rejects an unknown invoice with INVOICE_NOT_FOUND", async () => {
    const error = await expectBidStoreError(
      bidStore.createBid(bidInput({ invoice_id: MISSING_INVOICE })),
      "INVOICE_NOT_FOUND"
    );
    expect(error.message).toBe(`Invoice not found: ${MISSING_INVOICE}`);
  });

  it("rejects a non-Verified invoice with INVOICE_NOT_BIDDABLE", async () => {
    const error = await expectBidStoreError(
      bidStore.createBid(bidInput({ invoice_id: PENDING_INVOICE })),
      "INVOICE_NOT_BIDDABLE"
    );
    expect(error.message).toContain("Only Verified invoices accept bids");

    await expectBidStoreError(
      bidStore.createBid(bidInput({ invoice_id: FUNDED_INVOICE })),
      "INVOICE_NOT_BIDDABLE"
    );
  });

  it("rejects a duplicate active bid with DUPLICATE_ACTIVE_BID", async () => {
    await bidStore.createBid(bidInput());

    await expectBidStoreError(bidStore.createBid(bidInput()), "DUPLICATE_ACTIVE_BID");
    expect(await bidStore.getAllBidsForInvoice(VERIFIED_INVOICE)).toHaveLength(1);
  });

  it("allows the same investor to bid again once the first bid is withdrawn", async () => {
    const first = await bidStore.createBid(bidInput());
    await bidStore.updateBidStatus(first.bid_id, BidStatus.Withdrawn, INVESTOR_A);

    const second = await bidStore.createBid(bidInput({ bid_amount: "120", expected_return: "130" }));
    expect(second.status).toBe(BidStatus.Placed);
    expect(await bidStore.getAllBidsForInvoice(VERIFIED_INVOICE)).toHaveLength(2);
  });

  it("rejects a bid below the floor with INVALID_AMOUNT", async () => {
    const error = await expectBidStoreError(
      bidStore.createBid(bidInput({ bid_amount: "0", expected_return: "0" })),
      "INVALID_AMOUNT"
    );
    expect(error.message).toBe("Bid amount must be at least 1");
  });

  it("maps an unparseable amount to INVALID_AMOUNT instead of a raw SyntaxError", async () => {
    await expectBidStoreError(
      bidStore.createBid(bidInput({ bid_amount: "not-a-number" })),
      "INVALID_AMOUNT"
    );
    await expectBidStoreError(
      bidStore.createBid(bidInput({ expected_return: "1.5" })),
      "INVALID_RETURN"
    );
  });

  it("rejects expected_return below bid_amount with INVALID_RETURN", async () => {
    const error = await expectBidStoreError(
      bidStore.createBid(bidInput({ bid_amount: "100", expected_return: "99" })),
      "INVALID_RETURN"
    );
    expect(error.message).toBe(
      "Expected return must be greater than or equal to bid amount"
    );
  });

  it("leaves no row behind when validation fails inside the transaction", async () => {
    await expectBidStoreError(
      bidStore.createBid(bidInput({ invoice_id: PENDING_INVOICE })),
      "INVOICE_NOT_BIDDABLE"
    );
    expect(await bidStore.bidExists("0x" + "0".repeat(64))).toBe(false);
    const count = getDatabase()
      .prepare("SELECT COUNT(*) AS count FROM bids")
      .get() as { count: number };
    expect(count.count).toBe(0);
  });
});

describe("createBid persistence", () => {
  it("stamps contract_version, event_schema_version and indexed_at", async () => {
    const created = await bidStore.createBid(bidInput());

    expect(created.contract_version).toBe(1);
    expect(created.event_schema_version).toBe(1);
    expect(created.indexed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const stored = await bidStore.getBidById(created.bid_id);
    expect(stored).not.toBeNull();
    expect(stored).toMatchObject({
      bid_id: created.bid_id,
      invoice_id: VERIFIED_INVOICE,
      investor: INVESTOR_A,
      bid_amount: "100",
      expected_return: "110",
      status: BidStatus.Placed,
      timestamp: 1_700_000_000,
      expiration_timestamp: EXPIRATION,
      contract_version: 1,
      event_schema_version: 1,
    });
  });

  it("keeps i128-sized amounts as decimal strings", async () => {
    const huge = "170141183460469231731687303715884105727"; // i128::MAX
    const created = await bidStore.createBid(
      bidInput({ bid_amount: huge, expected_return: huge })
    );
    expect(created.bid_amount).toBe(huge);
    expect(created.expected_return).toBe(huge);
  });
});

describe("ranking", () => {
  const place = async (
    investor: string,
    bid_amount: string,
    expected_return: string,
    timestamp: number
  ) => {
    const bid = await bidStore.createBid(
      bidInput({ investor, bid_amount, expected_return, timestamp })
    );
    return bid.bid_id;
  };

  it("orders by profit, then expected_return, then bid_amount, then recency", async () => {
    // profit 10, expected_return 110
    const lowProfit = await place(INVESTOR_A, "100", "110", 1_700_000_500);
    // profit 30, expected_return 130 -> best
    const best = await place(INVESTOR_B, "100", "130", 1_700_000_100);
    // profit 10, expected_return 120 -> beats lowProfit on expected_return
    const midProfit = await place("G" + "C".repeat(55), "110", "120", 1_700_000_050);

    const ranked = await bidStore.getRankedBids(VERIFIED_INVOICE);
    expect(ranked.map((bid) => bid.bid_id)).toEqual([best, midProfit, lowProfit]);

    const top = await bidStore.getBestBid(VERIFIED_INVOICE);
    expect(top?.bid_id).toBe(best);
    expect((await bidStore.getRankedBids(VERIFIED_INVOICE, 1)).map((b) => b.bid_id)).toEqual([
      best,
    ]);
  });

  it("breaks an exact tie by newer timestamp, then bid_id ascending", async () => {
    const older = await place(INVESTOR_A, "100", "110", 1_700_000_100);
    const newer = await place(INVESTOR_B, "100", "110", 1_700_000_200);

    const ranked = await bidStore.getRankedBids(VERIFIED_INVOICE);
    expect(ranked.map((bid) => bid.bid_id)).toEqual([newer, older]);
  });

  it("excludes non-Placed bids and returns null when nothing is placed", async () => {
    expect(await bidStore.getBestBid(VERIFIED_INVOICE)).toBeNull();
    expect(await bidStore.getRankedBids(VERIFIED_INVOICE)).toEqual([]);

    const only = await place(INVESTOR_A, "100", "110", 1_700_000_100);
    await bidStore.updateBidStatus(only, BidStatus.Expired, INVESTOR_A);

    expect(await bidStore.getBestBid(VERIFIED_INVOICE)).toBeNull();
    expect(await bidStore.getRankedBids(VERIFIED_INVOICE)).toEqual([]);
    expect(await bidStore.getAllBidsForInvoice(VERIFIED_INVOICE)).toHaveLength(1);
  });
});

describe("getBidsPaginated", () => {
  const seed = async (count: number) => {
    const db = getDatabase();
    const insert = db.prepare(
      `INSERT INTO bids (
        bid_id, invoice_id, investor, bid_amount, expected_return, timestamp,
        status, expiration_timestamp, created_by,
        contract_version, event_schema_version, indexed_at
      ) VALUES (?, ?, ?, '100', '110', ?, 'Placed', ?, ?, 1, 1, '2026-12-23T00:00:00.000Z')`
    );
    const insertAll = db.transaction(() => {
      for (let i = 0; i < count; i++) {
        insert.run(
          `bid-${String(i).padStart(3, "0")}`,
          VERIFIED_INVOICE,
          INVESTOR_A,
          // every 5th bid shares a timestamp with its neighbour to exercise the tiebreak
          Math.floor(i / 5),
          EXPIRATION,
          INVESTOR_A
        );
      }
    });
    insertAll();
  };

  it("pages through every row exactly once with a scoped cursor", async () => {
    await seed(25);

    const seen: string[] = [];
    let cursor = null as ReturnType<typeof decodeCursor>;
    let pages = 0;

    do {
      const page = await bidStore.getBidsPaginated(VERIFIED_INVOICE, 10, cursor);
      pages++;
      expect(page.data.length).toBeLessThanOrEqual(10);
      seen.push(...page.data.map((bid) => bid.bid_id));
      cursor = page.next_cursor ? decodeCursor(page.next_cursor) : null;
      expect(page.has_more).toBe(cursor !== null);
      if (cursor) {
        expect(cursor.scope).toBe(`invoice_id=${encodeURIComponent(VERIFIED_INVOICE)}&status=Placed`);
      }
    } while (cursor);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it("has_more is false and next_cursor null on a single short page", async () => {
    await seed(3);
    const page = await bidStore.getBidsPaginated(VERIFIED_INVOICE, 10, null);
    expect(page.data).toHaveLength(3);
    expect(page.has_more).toBe(false);
    expect(page.next_cursor).toBeNull();
  });

  it("filters by investor and respects an explicit status", async () => {
    await seed(2);
    await bidStore.createBid(
      bidInput({ investor: INVESTOR_B, bid_amount: "200", expected_return: "220" })
    );

    const mine = await bidStore.getBidsPaginated(VERIFIED_INVOICE, 10, null, {
      investor: INVESTOR_B,
    });
    expect(mine.data).toHaveLength(1);
    expect(mine.data[0].investor).toBe(INVESTOR_B);

    const withdrawn = await bidStore.getBidsPaginated(VERIFIED_INVOICE, 10, null, {
      status: BidStatus.Withdrawn,
    });
    expect(withdrawn.data).toEqual([]);
  });

  it("rejects a cursor minted for a different filter scope", async () => {
    await seed(15);
    const first = await bidStore.getBidsPaginated(VERIFIED_INVOICE, 5, null);
    const cursor = decodeCursor(first.next_cursor!);
    expect(cursor).not.toBeNull();

    await expect(
      bidStore.getBidsPaginated(VERIFIED_INVOICE, 5, cursor, { investor: INVESTOR_B })
    ).rejects.toBeInstanceOf(PaginationError);
  });
});

describe("remaining store helpers", () => {
  it("updateBidStatus returns null for an unknown bid", async () => {
    expect(await bidStore.updateBidStatus("missing", BidStatus.Cancelled, INVESTOR_A)).toBeNull();
  });

  it("updateBidStatus rewrites the row and refreshes updated_at", async () => {
    const created = await bidStore.createBid(bidInput());
    const before = getDatabase()
      .prepare("SELECT updated_at FROM bids WHERE bid_id = ?")
      .get(created.bid_id) as { updated_at: string };

    const updated = await bidStore.updateBidStatus(
      created.bid_id,
      BidStatus.Accepted,
      INVESTOR_A
    );
    expect(updated?.status).toBe(BidStatus.Accepted);

    const after = getDatabase()
      .prepare("SELECT status, updated_at FROM bids WHERE bid_id = ?")
      .get(created.bid_id) as { status: string; updated_at: string };
    expect(after.status).toBe(BidStatus.Accepted);
    expect(after.updated_at >= before.updated_at).toBe(true);
  });

  it("getBidsForInvestor counts and slices per investor", async () => {
    await bidStore.createBid(bidInput({ bid_amount: "100", expected_return: "110" }));
    await bidStore.createBid(
      bidInput({
        invoice_id: VERIFIED_INVOICE_2,
        bid_amount: "200",
        expected_return: "210",
        timestamp: 1_700_000_900,
      })
    );
    await bidStore.createBid(
      bidInput({
        investor: INVESTOR_B,
        invoice_id: VERIFIED_INVOICE_2,
        bid_amount: "300",
        expected_return: "310",
      })
    );

    const all = await bidStore.getBidsForInvestor(INVESTOR_A);
    expect(all.total).toBe(2);
    expect(all.bids).toHaveLength(2);

    const firstPage = await bidStore.getBidsForInvestor(INVESTOR_A, 1, 0);
    expect(firstPage.total).toBe(2);
    expect(firstPage.bids).toHaveLength(1);
  });

  it("bidExists and getBidById agree on presence", async () => {
    expect(await bidStore.bidExists("nope")).toBe(false);
    expect(await bidStore.getBidById("nope")).toBeNull();

    const created = await bidStore.createBid(bidInput());
    expect(await bidStore.bidExists(created.bid_id)).toBe(true);
    expect((await bidStore.getBidById(created.bid_id))?.bid_id).toBe(created.bid_id);
  });
});
