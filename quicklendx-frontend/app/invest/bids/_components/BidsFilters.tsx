import React from "react";
import type { BidStatusFilter, BidSort } from "../_lib/view-model";

interface BidsFiltersProps {
  statusFilter: BidStatusFilter;
  sort: BidSort;
  invoiceFilter: string;
  onStatusChange: (s: BidStatusFilter) => void;
  onSortChange: (s: BidSort) => void;
  onInvoiceChange: (s: string) => void;
  onRefresh: () => void;
}

const selectClass =
  "min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600";

export function BidsFilters({
  statusFilter,
  sort,
  invoiceFilter,
  onStatusChange,
  onSortChange,
  onInvoiceChange,
  onRefresh,
}: BidsFiltersProps) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:flex-wrap sm:items-end">
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        Status
        <select
          className={selectClass}
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value as BidStatusFilter)}
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="placed">Open</option>
          <option value="accepted">Accepted</option>
          <option value="expired">Expired</option>
          <option value="withdrawn">Withdrawn</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        Sort
        <select
          className={selectClass}
          value={sort}
          onChange={(e) => onSortChange(e.target.value as BidSort)}
          aria-label="Sort bids"
        >
          <option value="date_desc">Date: newest first</option>
          <option value="date_asc">Date: oldest first</option>
          <option value="expiry_asc">Expires: soonest first</option>
          <option value="expiry_desc">Expires: latest first</option>
          <option value="amount_asc">Amount: lowest first</option>
          <option value="amount_desc">Amount: highest first</option>
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        Invoice ID
        <input
          type="search"
          className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          placeholder="Filter by invoice ID"
          value={invoiceFilter}
          onChange={(e) => onInvoiceChange(e.target.value)}
          aria-label="Filter by invoice ID"
        />
      </label>

      <button
        type="button"
        onClick={onRefresh}
        className="min-h-10 rounded-md border border-blue-700 px-4 text-sm font-semibold text-blue-800 hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-600 sm:ml-auto"
      >
        Refresh
      </button>
    </div>
  );
}
