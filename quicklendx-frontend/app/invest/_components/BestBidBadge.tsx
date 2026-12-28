import React from "react";
import { Bid } from "../_lib/view-model";
import { TokenAmount } from "../../components/TokenAmount";

export interface BestBidBadgeProps {
  bid?: Bid | null;
  loading?: boolean;
  /** The value may be out of date (`is_stale` from the read-through cache). */
  stale?: boolean;
  /** The best bid could not be fetched, so whether there are bids is unknown. */
  failed?: boolean;
  currency?: string;
}

function StaleIndicator() {
  return (
    <span className="ml-2 text-amber-700 font-medium">May be out of date</span>
  );
}

export function BestBidBadge({
  bid,
  loading,
  stale,
  failed,
  currency,
}: BestBidBadgeProps) {
  if (loading) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-gray-400 animate-pulse">
        <span className="inline-block w-2 h-2 rounded-full bg-gray-300"></span>
        <span>Checking bids…</span>
      </div>
    );
  }

  if (failed) {
    return (
      <span className="inline-flex items-center text-xs text-gray-500 font-medium">
        Best bid unavailable
      </span>
    );
  }

  if (!bid) {
    return (
      <span className="inline-flex items-center text-xs text-gray-500 font-medium">
        No bids yet
        {stale && <StaleIndicator />}
      </span>
    );
  }

  return (
    <div className="flex items-center justify-between text-xs bg-amber-50 border border-amber-200 text-amber-900 px-2 py-1 rounded">
      <span className="font-medium">Best Bid:</span>
      <TokenAmount
        className="font-semibold"
        amount={bid.bid_amount}
        decimals={7}
        currency={currency}
      />
      {stale && <StaleIndicator />}
    </div>
  );
}
