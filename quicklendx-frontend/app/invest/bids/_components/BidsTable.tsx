import React from "react";
import Link from "next/link";
import type { EnrichedBid, BidPosition } from "../_lib/view-model";
import { formatCountdown, srCountdown } from "../_lib/view-model";
import { BidStatusBadge } from "./BidStatusBadge";
import { BidPositionBadge } from "./BidPositionBadge";
import { BidRowSkeleton } from "./BidRowSkeleton";
import { TokenAmount } from "../../../components/TokenAmount";

interface BidsTableProps {
  bids: EnrichedBid[];
  loading: boolean;
  /** Map from invoice_id -> best bid amount string (or undefined if not yet loaded). */
  bestBidAmounts: Record<string, string | null | undefined>;
  bestBidLoading: boolean;
  /** nowMs injected so the countdown reflects the current tick. */
  nowMs: number;
}

function shortInvoiceId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

export function BidsTable({
  bids,
  loading,
  bestBidAmounts,
  bestBidLoading,
  nowMs,
}: BidsTableProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <table
        aria-label="Your bids"
        aria-busy={loading}
        className="bids-table w-full border-collapse text-left text-sm"
      >
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
          <tr>
            {[
              "Invoice",
              "Bid Amount",
              "Expires",
              "Date",
              "Status",
              "Position",
            ].map((h) => (
              <th key={h} scope="col" className="px-4 py-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {loading
            ? Array.from({ length: 5 }, (_, i) => <BidRowSkeleton key={i} />)
            : bids.map((bid, index) => {
                // Recalculate secondsLeft from the current nowMs tick
                const nowSec = nowMs / 1000;
                const secondsLeft = bid.expiration_timestamp - nowSec;
                const clientExpired =
                  secondsLeft <= 0 && bid.status === "Placed";

                const bestAmount = bestBidAmounts[bid.invoice_id];
                let position: BidPosition = { kind: "unknown" };
                if (bid.status === "Placed" && !clientExpired) {
                  if (bestAmount !== undefined) {
                    // Import compareToBestBid inline to avoid circular dep
                    if (bestAmount == null) {
                      position = { kind: "unknown" };
                    } else {
                      try {
                        const mine = BigInt(bid.bid_amount);
                        const best = BigInt(bestAmount);
                        position =
                          mine <= best
                            ? { kind: "leading" }
                            : { kind: "outbid", outbidByAmount: mine - best };
                      } catch {
                        position = { kind: "unknown" };
                      }
                    }
                  }
                }

                return (
                  <tr
                    key={bid.bid_id}
                    id={`bid-row-${bid.bid_id}`}
                    data-testid="bid-row"
                    data-row-index={index}
                    tabIndex={-1}
                    className="text-slate-800 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-600"
                  >
                    <td data-label="Invoice" className="px-4 py-4">
                      <Link
                        href={`/invest/invoices/${encodeURIComponent(bid.invoice_id)}`}
                        title={bid.invoice_id}
                        className="font-mono text-blue-800 underline decoration-blue-300 underline-offset-2 hover:text-blue-950 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {shortInvoiceId(bid.invoice_id)}
                      </Link>
                    </td>

                    <td
                      data-label="Bid Amount"
                      className="px-4 py-4 tabular-nums"
                    >
                      <TokenAmount amount={bid.bid_amount} decimals={7} />
                    </td>

                    <td data-label="Expires" className="px-4 py-4">
                      {bid.status === "Placed" ? (
                        <span
                          aria-label={srCountdown(secondsLeft)}
                          title={new Date(
                            bid.expiration_timestamp * 1000
                          ).toUTCString()}
                        >
                          <span aria-hidden="true">
                            {clientExpired
                              ? "Expired"
                              : formatCountdown(secondsLeft)}
                          </span>
                          <span className="sr-only">
                            {srCountdown(secondsLeft)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td data-label="Date" className="px-4 py-4">
                      <time
                        dateTime={new Date(bid.timestamp * 1000).toISOString()}
                      >
                        {formatDate(bid.timestamp)}
                      </time>
                    </td>

                    <td data-label="Status" className="px-4 py-4">
                      <BidStatusBadge
                        status={bid.status}
                        clientExpired={clientExpired}
                      />
                    </td>

                    <td data-label="Position" className="px-4 py-4">
                      {bid.status === "Placed" && !clientExpired ? (
                        <BidPositionBadge
                          position={position}
                          loading={bestBidLoading && bestAmount === undefined}
                        />
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
        </tbody>
      </table>
    </div>
  );
}
