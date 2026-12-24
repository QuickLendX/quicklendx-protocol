import React from "react";
import Link from "next/link";
import type { BidStatusFilter } from "../_lib/view-model";

interface BidsEmptyStateProps {
  statusFilter: BidStatusFilter;
  invoiceFilter: string;
}

export function BidsEmptyState({
  statusFilter,
  invoiceFilter,
}: BidsEmptyStateProps) {
  const isFiltered = statusFilter !== "all" || invoiceFilter.trim().length > 0;

  return (
    <div
      className="rounded-xl border border-slate-200 bg-white py-16 text-center"
      data-testid="bids-empty-state"
    >
      <p className="text-sm font-medium text-gray-900">
        {isFiltered ? "No bids match your filters" : "No bids yet"}
      </p>
      <p className="mt-1 text-sm text-gray-500">
        {isFiltered
          ? "Try adjusting the status or invoice filter."
          : "Once you place a bid on an invoice it will appear here."}
      </p>
      {!isFiltered && (
        <Link
          href="/invest"
          className="mt-4 inline-block text-sm font-semibold text-blue-700 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          Browse the marketplace
        </Link>
      )}
    </div>
  );
}
