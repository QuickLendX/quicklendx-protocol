import {
  enrichBid,
  groupBids,
  formatCountdown,
  srCountdown,
  compareToBestBid,
  sortBids,
  type EnrichedBid,
} from "../view-model";
import type { Bid } from "../../../_lib/view-model";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeBid(overrides: Partial<Bid> = {}): Bid {
  return {
    bid_id: "bid-1",
    invoice_id: "inv-1",
    investor: "GINVESTOR",
    bid_amount: "1000",
    expected_return: "1050",
    timestamp: 1_700_000_000,
    status: "Placed",
    expiration_timestamp: 1_800_000_000,
    ...overrides,
  };
}

function makeEnriched(overrides: Partial<Bid> = {}): EnrichedBid {
  const bid = makeBid(overrides);
  return enrichBid(bid, 1_700_000_000 * 1000);
}

// ---------------------------------------------------------------------------
// enrichBid
// ---------------------------------------------------------------------------

describe("enrichBid", () => {
  it("computes secondsLeft as expiration_timestamp minus now in seconds", () => {
    const bid = makeBid({ expiration_timestamp: 1_800_000_100 });
    const nowMs = 1_800_000_000 * 1000; // exactly 100 s before expiry
    const result = enrichBid(bid, nowMs);
    expect(result.secondsLeft).toBeCloseTo(100, 0);
  });

  it("sets clientExpired=true when Placed and secondsLeft <= 0", () => {
    const bid = makeBid({ expiration_timestamp: 1_700_000_000, status: "Placed" });
    const nowMs = (1_700_000_000 + 1) * 1000; // 1 second after expiry
    const result = enrichBid(bid, nowMs);
    expect(result.clientExpired).toBe(true);
  });

  it("sets clientExpired=false for non-Placed status even if past expiry", () => {
    const bid = makeBid({ expiration_timestamp: 1_700_000_000, status: "Accepted" });
    const nowMs = (1_700_000_000 + 1) * 1000;
    const result = enrichBid(bid, nowMs);
    expect(result.clientExpired).toBe(false);
  });

  it("preserves all original bid fields", () => {
    const bid = makeBid({ bid_amount: "9999999999999999999" });
    const result = enrichBid(bid, 1_000_000_000_000);
    expect(result.bid_amount).toBe("9999999999999999999");
    expect(result.bid_id).toBe("bid-1");
  });
});

// ---------------------------------------------------------------------------
// groupBids
// ---------------------------------------------------------------------------

describe("groupBids", () => {
  it("routes each status to the correct group", () => {
    const placed = makeEnriched({ status: "Placed" });
    const accepted = makeEnriched({ status: "Accepted", bid_id: "b2", invoice_id: "inv-2" });
    const expired = makeEnriched({ status: "Expired", bid_id: "b3", invoice_id: "inv-3" });
    const withdrawn = makeEnriched({ status: "Withdrawn", bid_id: "b4", invoice_id: "inv-4" });
    const cancelled = makeEnriched({ status: "Cancelled", bid_id: "b5", invoice_id: "inv-5" });

    const groups = groupBids([placed, accepted, expired, withdrawn, cancelled]);
    expect(groups.placed).toHaveLength(1);
    expect(groups.accepted).toHaveLength(1);
    expect(groups.expired).toHaveLength(1);
    expect(groups.withdrawn).toHaveLength(1);
    expect(groups.cancelled).toHaveLength(1);
  });

  it("moves a clientExpired Placed bid into the expired group", () => {
    // Simulate clientExpired=true by using a bid whose expiration is in the past
    const bid = makeBid({ expiration_timestamp: 1_600_000_000, status: "Placed" });
    const enriched = enrichBid(bid, 1_700_000_000 * 1000); // well past expiry
    expect(enriched.clientExpired).toBe(true);

    const groups = groupBids([enriched]);
    expect(groups.placed).toHaveLength(0);
    expect(groups.expired).toHaveLength(1);
  });

  it("returns empty arrays for each group when given no bids", () => {
    const groups = groupBids([]);
    expect(groups.placed).toEqual([]);
    expect(groups.accepted).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// formatCountdown
// ---------------------------------------------------------------------------

describe("formatCountdown", () => {
  it('returns "Expired" for zero or negative values', () => {
    expect(formatCountdown(0)).toBe("Expired");
    expect(formatCountdown(-1)).toBe("Expired");
    expect(formatCountdown(-100000)).toBe("Expired");
  });

  it("shows days and hours for durations >= 1 day", () => {
    const twoDays = 2 * 24 * 3600 + 4 * 3600;
    expect(formatCountdown(twoDays)).toBe("2 days, 4 hours");
  });

  it("shows hours and minutes for durations between 1 and 24 hours", () => {
    const threeHoursTen = 3 * 3600 + 10 * 60;
    expect(formatCountdown(threeHoursTen)).toBe("3 hours, 10 minutes");
  });

  it("shows only minutes for durations below an hour", () => {
    expect(formatCountdown(45 * 60)).toBe("45 minutes");
  });

  it("returns '< 1 minute' for durations below 60 seconds", () => {
    expect(formatCountdown(59)).toBe("< 1 minute");
  });

  it("uses singular for exactly 1 unit", () => {
    expect(formatCountdown(1 * 24 * 3600 + 1 * 3600)).toBe("1 day, 1 hour");
    expect(formatCountdown(1 * 3600 + 1 * 60)).toBe("1 hour, 1 minute");
    expect(formatCountdown(60)).toBe("1 minute");
  });
});

// ---------------------------------------------------------------------------
// srCountdown
// ---------------------------------------------------------------------------

describe("srCountdown", () => {
  it('returns "Expired" for non-positive secondsLeft', () => {
    expect(srCountdown(0)).toBe("Expired");
  });

  it('appends "remaining" to the formatted countdown', () => {
    expect(srCountdown(60)).toBe("1 minute remaining");
  });
});

// ---------------------------------------------------------------------------
// compareToBestBid
// ---------------------------------------------------------------------------

describe("compareToBestBid", () => {
  it("returns leading when our bid equals the best", () => {
    expect(compareToBestBid("1000", "1000")).toEqual({ kind: "leading" });
  });

  it("returns leading when our bid is strictly lower (better) than the best", () => {
    expect(compareToBestBid("900", "1000")).toEqual({ kind: "leading" });
  });

  it("returns outbid with correct difference when our bid is higher", () => {
    const result = compareToBestBid("1200", "1000");
    expect(result).toEqual({ kind: "outbid", outbidByAmount: BigInt(200) });
  });

  it("handles BigInt values above Number.MAX_SAFE_INTEGER correctly", () => {
    // 2^53 + 1 and 2^53 — difference is 1, not imprecise under BigInt
    const above = String(BigInt(2 ** 53) + BigInt(1));
    const at = String(BigInt(2 ** 53));
    const result = compareToBestBid(above, at);
    expect(result).toEqual({ kind: "outbid", outbidByAmount: BigInt(1) });
  });

  it("returns unknown when bestBidAmount is null", () => {
    expect(compareToBestBid("1000", null)).toEqual({ kind: "unknown" });
  });

  it("returns unknown when bestBidAmount is undefined", () => {
    expect(compareToBestBid("1000", undefined)).toEqual({ kind: "unknown" });
  });

  it("returns unknown when amounts are not valid integer strings", () => {
    expect(compareToBestBid("not-a-number", "1000")).toEqual({ kind: "unknown" });
  });
});

// ---------------------------------------------------------------------------
// sortBids
// ---------------------------------------------------------------------------

describe("sortBids", () => {
  const bid1 = makeEnriched({ bid_id: "b1", timestamp: 100, bid_amount: "300", expiration_timestamp: 1000 });
  const bid2 = makeEnriched({ bid_id: "b2", timestamp: 200, bid_amount: "100", expiration_timestamp: 500 });
  const bid3 = makeEnriched({ bid_id: "b3", timestamp: 150, bid_amount: "200", expiration_timestamp: 750 });

  it("date_desc: newest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "date_desc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b2", "b3", "b1"]);
  });

  it("date_asc: oldest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "date_asc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b1", "b3", "b2"]);
  });

  it("amount_asc: lowest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "amount_asc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b2", "b3", "b1"]);
  });

  it("amount_desc: highest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "amount_desc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b1", "b3", "b2"]);
  });

  it("expiry_asc: soonest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "expiry_asc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b2", "b3", "b1"]);
  });

  it("expiry_desc: latest first", () => {
    const sorted = sortBids([bid1, bid2, bid3], "expiry_desc");
    expect(sorted.map((b) => b.bid_id)).toEqual(["b1", "b3", "b2"]);
  });

  it("does not mutate the input array", () => {
    const input = [bid2, bid1, bid3];
    sortBids(input, "date_desc");
    expect(input[0].bid_id).toBe("b2");
  });
});
