import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fc from "fast-check";
import pool from "../services/database";
import { SnapshotService } from "../services/snapshotService";
import type { BidEvent, TopBid } from "../types/snapshot";
import { compareBidsForRanking, type BidRankingFields } from "../lib/bidRanking";

jest.mock("pg");

const pgPool = pool as unknown as { connect: jest.Mock };
const mockClient = {
  query: jest.fn(),
  release: jest.fn(),
};

let bestBid: Record<string, unknown> | undefined;
let topBids: TopBid[] | null;

function storeBestBid(values: unknown[]): Record<string, unknown> {
  const [
    invoice_id, bid_id, investor, bid_amount, expected_return, timestamp,
    expiration_timestamp, block_timestamp, transaction_sequence, ledger_index, last_updated,
  ] = values;
  return {
    invoice_id, bid_id, investor, bid_amount, expected_return, timestamp,
    expiration_timestamp, block_timestamp, transaction_sequence, ledger_index, last_updated,
  };
}

function makeTopBid(overrides: Partial<TopBid> & { bid_id: string }): TopBid {
  return {
    investor: "investor",
    bid_amount: "100",
    expected_return: "150",
    timestamp: 1,
    expiration_timestamp: 100,
    rank: 0,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<BidEvent> = {}): BidEvent {
  return {
    event_type: "BidPlaced",
    bid_id: "bid-new",
    invoice_id: "invoice-1",
    investor: "investor-new",
    bid_amount: "90",
    expected_return: "140",
    timestamp: 10,
    expiration_timestamp: 100,
    block_timestamp: 10,
    transaction_sequence: 1,
    ledger_index: 1,
    ...overrides,
  };
}

function rankingBid(
  amount: bigint,
  profit: bigint,
  timestamp: number,
  bid_id: string,
): BidRankingFields {
  return {
    bid_id,
    bid_amount: amount.toString(),
    expected_return: (amount + profit).toString(),
    timestamp,
  };
}

const rankingBidArbitrary = fc.record({
  amount: fc.bigInt({ min: 1n, max: 10n ** 30n }),
  profit: fc.bigInt({ min: 0n, max: 10n ** 30n }),
  timestamp: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
  bid_id: fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/),
}).map(({ amount, profit, timestamp, bid_id }) =>
  rankingBid(amount, profit, timestamp, bid_id),
);

describe("compareBidsForRanking", () => {
  it("ranks a higher-profit, lower-amount bid first", () => {
    const higherProfit = rankingBid(900n, 300n, 10, "bid-a");
    const largerAmount = rankingBid(1_200n, 100n, 10, "bid-b");

    expect(compareBidsForRanking(higherProfit, largerAmount)).toBe(-1);
  });

  it("is a total, antisymmetric ordering", () => {
    fc.assert(
      fc.property(rankingBidArbitrary, rankingBidArbitrary, (a, b) => {
        const ab = compareBidsForRanking(a, b);
        const ba = compareBidsForRanking(b, a);

        expect([-1, 0, 1]).toContain(ab);
        expect(ab + ba).toBe(0);
      }),
    );
  });

  it("is transitive", () => {
    fc.assert(
      fc.property(
        rankingBidArbitrary,
        rankingBidArbitrary,
        rankingBidArbitrary,
        (a, b, c) => {
          const ab = compareBidsForRanking(a, b);
          const bc = compareBidsForRanking(b, c);
          if (ab <= 0 && bc <= 0) {
            expect(compareBidsForRanking(a, c)).toBeLessThanOrEqual(0);
          }
        },
      ),
    );
  });

  it("uses newer timestamps and then ascending bid IDs as tie breakers", () => {
    const base = rankingBid(100n, 20n, 10, "bid-b");
    expect(compareBidsForRanking({ ...base, timestamp: 11 }, base)).toBe(-1);
    expect(compareBidsForRanking({ ...base, bid_id: "bid-a" }, base)).toBe(-1);
  });
});

describe("SnapshotService bid ranking", () => {
  beforeEach(() => {
    bestBid = undefined;
    topBids = null;
    mockClient.release.mockReset();
    mockClient.query.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
      const statement = sql.trim();
      if (statement === "BEGIN" || statement === "COMMIT" || statement === "ROLLBACK") {
        return { rows: [] };
      }
      if (statement.startsWith("SELECT * FROM best_bids")) {
        return { rows: bestBid ? [{ ...bestBid }] : [] };
      }
      if (statement.startsWith("UPDATE best_bids SET") || statement.startsWith("INSERT INTO best_bids")) {
        bestBid = storeBestBid(values);
        return { rows: [] };
      }
      if (statement.startsWith("DELETE FROM best_bids")) {
        if (bestBid?.invoice_id === values[0] && bestBid.bid_id === values[1]) {
          const removed = bestBid;
          bestBid = undefined;
          return { rows: [removed] };
        }
        return { rows: [] };
      }
      if (statement.startsWith("SELECT top_bids")) {
        return { rows: topBids ? [{ top_bids: structuredClone(topBids) }] : [] };
      }
      if (statement.startsWith("UPDATE top_bids_snapshots")) {
        topBids = JSON.parse(String(values[1]));
        return { rows: [] };
      }
      if (statement.startsWith("INSERT INTO top_bids_snapshots")) {
        topBids = JSON.parse(String(values[1]));
        return { rows: [] };
      }
      if (statement.startsWith("DELETE FROM top_bids_snapshots")) {
        topBids = null;
        return { rows: [] };
      }
      throw new Error(`Unexpected query: ${statement}`);
    });
    pgPool.connect.mockReset().mockResolvedValue(mockClient);
  });

  it("keeps best_bids and top_bids_snapshots in contract order", async () => {
    bestBid = storeBestBid([
      "invoice-1", "larger-low-profit", "investor-a", "1200", "1300", 8,
      100, 8, 1, 1, 1,
    ]);
    topBids = [
      makeTopBid({
        bid_id: "larger-low-profit",
        bid_amount: "1200",
        expected_return: "1300",
        timestamp: 8,
      }),
    ];

    await SnapshotService.processBidEvent(makeEvent({
      bid_id: "higher-profit-lower-amount",
      bid_amount: "900",
      expected_return: "1200",
    }));

    expect(bestBid?.bid_id).toBe("higher-profit-lower-amount");
    expect(topBids?.map((bid) => bid.bid_id)).toEqual([
      "higher-profit-lower-amount",
      "larger-low-profit",
    ]);
  });

  it("promotes the highest-ranked runner-up when the best bid is withdrawn", async () => {
    bestBid = storeBestBid([
      "invoice-1", "best", "investor-best", "900", "1300", 10,
      100, 10, 1, 1, 1,
    ]);
    topBids = [
      {
        ...makeTopBid({
          bid_id: "best",
          investor: "investor-best",
          bid_amount: "900",
          expected_return: "1300",
          timestamp: 10,
        }),
        block_timestamp: 10,
        transaction_sequence: 1,
        ledger_index: 1,
      },
      {
        ...makeTopBid({
          bid_id: "larger-low-profit",
          investor: "investor-large",
          bid_amount: "1200",
          expected_return: "1300",
          timestamp: 8,
        }),
        block_timestamp: 8,
        transaction_sequence: 2,
        ledger_index: 2,
      },
      {
        ...makeTopBid({
          bid_id: "runner-up",
          investor: "investor-runner-up",
          bid_amount: "700",
          expected_return: "1000",
          timestamp: 9,
        }),
        block_timestamp: 9,
        transaction_sequence: 3,
        ledger_index: 4,
      },
    ];

    await SnapshotService.processBidEvent(makeEvent({
      event_type: "BidWithdrawn",
      bid_id: "best",
    }));

    expect(bestBid).toMatchObject({
      bid_id: "runner-up",
      investor: "investor-runner-up",
      block_timestamp: 9,
      transaction_sequence: 3,
      ledger_index: 4,
    });
    expect(topBids?.map((bid) => [bid.bid_id, bid.rank])).toEqual([
      ["runner-up", 1],
      ["larger-low-profit", 2],
    ]);
  });

  it("does not replace best_bids when a non-best bid is withdrawn", async () => {
    bestBid = storeBestBid([
      "invoice-1", "best", "investor-best", "900", "1300", 10,
      100, 10, 1, 1, 1,
    ]);
    topBids = [
      makeTopBid({ bid_id: "best", bid_amount: "900", expected_return: "1300", timestamp: 10 }),
      makeTopBid({ bid_id: "runner-up", bid_amount: "700", expected_return: "1000", timestamp: 9 }),
    ];

    await SnapshotService.processBidEvent(makeEvent({
      event_type: "BidWithdrawn",
      bid_id: "runner-up",
    }));

    expect(bestBid?.bid_id).toBe("best");
    expect(mockClient.query).not.toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO best_bids"),
      expect.anything(),
    );
  });
});
