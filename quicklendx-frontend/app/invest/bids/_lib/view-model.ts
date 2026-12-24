/**
 * View model for the investor bids page (/invest/bids).
 *
 * All functions here are pure (no side-effects, no I/O) and accept an
 * injectable clock so tests can pin or advance time without patching globals.
 */

import type { Bid, BidStatus } from "../../_lib/view-model";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A bid enriched with client-side derived fields. */
export interface EnrichedBid extends Bid {
  /** True when the client clock says this bid has expired, even if the API
   *  still says "Placed".  The UI uses this to flag overdue bids immediately. */
  clientExpired: boolean;
  /** Seconds remaining until expiration_timestamp.  Zero or negative = expired. */
  secondsLeft: number;
}

/** The bid comparison result for a single Placed bid. */
export type BidPosition =
  | { kind: "leading" }
  | { kind: "outbid"; outbidByAmount: bigint }
  | { kind: "unknown" };

/** All bids grouped by their effective status. */
export type GroupedBids = {
  placed: EnrichedBid[];
  accepted: EnrichedBid[];
  expired: EnrichedBid[];
  withdrawn: EnrichedBid[];
  cancelled: EnrichedBid[];
};

export type BidStatusGroup = keyof GroupedBids;

export const BID_STATUS_GROUP_LABELS: Record<BidStatusGroup, string> = {
  placed: "Open",
  accepted: "Accepted",
  expired: "Expired",
  withdrawn: "Withdrawn",
  cancelled: "Cancelled",
};

/** Sort options for the bids table. */
export type BidSort =
  | "date_desc"
  | "date_asc"
  | "amount_desc"
  | "amount_asc"
  | "expiry_asc"
  | "expiry_desc";

export type BidStatusFilter = BidStatusGroup | "all";

// ---------------------------------------------------------------------------
// Enrichment
// ---------------------------------------------------------------------------

/**
 * Adds `clientExpired` and `secondsLeft` to a bid.
 * @param bid   - Raw bid from the API.
 * @param nowMs - Injected clock (milliseconds).
 */
export function enrichBid(bid: Bid, nowMs: number): EnrichedBid {
  const nowSeconds = nowMs / 1000;
  const secondsLeft = bid.expiration_timestamp - nowSeconds;
  const clientExpired =
    secondsLeft <= 0 && bid.status === "Placed";
  return { ...bid, clientExpired, secondsLeft };
}

/** Enrich an array of bids. */
export function enrichBids(bids: Bid[], nowMs: number): EnrichedBid[] {
  return bids.map((b) => enrichBid(b, nowMs));
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

/**
 * Split enriched bids into status groups.
 * Bids the client has flagged as clientExpired are placed in the "expired" group
 * regardless of their API status, so the investor sees them as expired immediately.
 */
export function groupBids(bids: EnrichedBid[]): GroupedBids {
  const groups: GroupedBids = {
    placed: [],
    accepted: [],
    expired: [],
    withdrawn: [],
    cancelled: [],
  };

  for (const bid of bids) {
    if (bid.clientExpired) {
      groups.expired.push(bid);
      continue;
    }
    switch (bid.status) {
      case "Placed":
        groups.placed.push(bid);
        break;
      case "Accepted":
        groups.accepted.push(bid);
        break;
      case "Expired":
        groups.expired.push(bid);
        break;
      case "Withdrawn":
        groups.withdrawn.push(bid);
        break;
      case "Cancelled":
        groups.cancelled.push(bid);
        break;
      default: {
        // Exhaustiveness check at compile-time; fall through to placed at runtime.
        const _: never = bid.status as never;
        void _;
        groups.placed.push(bid);
      }
    }
  }

  return groups;
}

// ---------------------------------------------------------------------------
// Countdown formatting
// ---------------------------------------------------------------------------

/**
 * Format seconds left into a human-readable countdown string.
 * Returns "Expired" for zero or negative values.
 */
export function formatCountdown(secondsLeft: number): string {
  if (secondsLeft <= 0) return "Expired";

  const totalMinutes = Math.floor(secondsLeft / 60);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  const remMinutes = totalMinutes % 60;

  const plural = (n: number, unit: string) =>
    `${n} ${unit}${n === 1 ? "" : "s"}`;

  if (days > 0) {
    return `${plural(days, "day")}, ${plural(remHours, "hour")}`;
  }
  if (totalHours > 0) {
    return `${plural(totalHours, "hour")}, ${plural(remMinutes, "minute")}`;
  }
  if (remMinutes > 0) {
    return `${plural(remMinutes, "minute")}`;
  }
  return "< 1 minute";
}

/** Screen-reader text for a countdown — called once per render, not per tick. */
export function srCountdown(secondsLeft: number): string {
  if (secondsLeft <= 0) return "Expired";
  return `${formatCountdown(secondsLeft)} remaining`;
}

// ---------------------------------------------------------------------------
// Outbid comparison (BigInt safe — amounts are i128 strings)
// ---------------------------------------------------------------------------

/**
 * Compare a bid against the invoice's current best bid.
 *
 * Both amounts are i128 strings; BigInt is used throughout to avoid the
 * ~2^53 precision limit of IEEE-754 doubles.
 *
 * @param bidAmount     - The investor's bid_amount (string).
 * @param bestBidAmount - The best bid's bid_amount (string), or null when
 *                        the invoice has no bids or the fetch failed.
 * @returns BidPosition indicating whether the investor is leading or outbid.
 */
export function compareToBestBid(
  bidAmount: string,
  bestBidAmount: string | null | undefined
): BidPosition {
  if (bestBidAmount == null) return { kind: "unknown" };

  let mine: bigint;
  let best: bigint;
  try {
    mine = BigInt(bidAmount);
    best = BigInt(bestBidAmount);
  } catch {
    return { kind: "unknown" };
  }

  // A lower bid_amount wins (the investor who accepts the smallest return wins).
  // So if our amount is <= the best, we ARE the best (or tied).
  if (mine <= best) {
    return { kind: "leading" };
  }

  return { kind: "outbid", outbidByAmount: mine - best };
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

function safeIntString(s: string): bigint {
  try {
    return BigInt(s);
  } catch {
    return BigInt(0);
  }
}

/** Sort a flat array of enriched bids. */
export function sortBids(bids: EnrichedBid[], sort: BidSort): EnrichedBid[] {
  const copy = [...bids];
  copy.sort((a, b) => {
    switch (sort) {
      case "date_asc":
        return a.timestamp - b.timestamp;
      case "date_desc":
        return b.timestamp - a.timestamp;
      case "expiry_asc":
        return a.expiration_timestamp - b.expiration_timestamp;
      case "expiry_desc":
        return b.expiration_timestamp - a.expiration_timestamp;
      case "amount_asc": {
        const diff = safeIntString(a.bid_amount) - safeIntString(b.bid_amount);
        return diff < 0n ? -1 : diff > 0n ? 1 : 0;
      }
      case "amount_desc": {
        const diff = safeIntString(b.bid_amount) - safeIntString(a.bid_amount);
        return diff < 0n ? -1 : diff > 0n ? 1 : 0;
      }
      default:
        return b.timestamp - a.timestamp;
    }
  });
  return copy;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** All bid statuses in a stable display order. */
export const ALL_BID_STATUSES: BidStatus[] = [
  "Placed",
  "Accepted",
  "Expired",
  "Withdrawn",
  "Cancelled",
];
