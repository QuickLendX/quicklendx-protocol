import React from "react";
import type { BidPosition } from "../_lib/view-model";

interface BidPositionBadgeProps {
  position: BidPosition;
  loading?: boolean;
}

export function BidPositionBadge({ position, loading }: BidPositionBadgeProps) {
  if (loading) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-gray-400 animate-pulse">
        <span className="inline-block h-2 w-2 rounded-full bg-gray-300" aria-hidden="true" />
        Checking…
      </span>
    );
  }

  if (position.kind === "leading") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
        <span aria-hidden="true">★</span>
        Leading
      </span>
    );
  }

  if (position.kind === "outbid") {
    const diff = (() => {
      try {
        return position.outbidByAmount.toLocaleString();
      } catch {
        return String(position.outbidByAmount);
      }
    })();
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
        title={`Outbid by ${diff}`}
      >
        <span aria-hidden="true">↓</span>
        Outbid by {diff}
      </span>
    );
  }

  // unknown — best-bid fetch failed or not yet loaded
  return (
    <span className="text-xs text-gray-400">—</span>
  );
}
