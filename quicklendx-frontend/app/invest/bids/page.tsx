"use client";

/**
 * /invest/bids — investor bid tracking page.
 *
 * Shows all bids placed by the connected wallet, grouped by status,
 * with live countdowns to expiration and leading/outbid badges for
 * open bids (compared to the invoice's current best bid).
 *
 * Key behaviours
 * - Wallet gate: same pattern as /portfolio.
 * - Single shared interval (60 s) drives countdowns; paused when the
 *   document is hidden to avoid unnecessary work.
 * - Refetches bids when the tab regains focus (visibilitychange).
 * - Best-bid lookups are batched and deduplicated via the read-through
 *   cache (many bids on the same invoice → one network request).
 * - Screen-reader text for countdowns is set once per render cycle, not
 *   per second, so live regions are not spammed.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";

import { useApiQuery } from "../../lib/api/useApiQuery";
import { useWallet } from "../../lib/wallet/WalletProvider";
import {
  listInvestorBids,
  batchFetchBestBids,
  type BestBidMap,
} from "../../lib/api/bids";
import {
  enrichBids,
  groupBids,
  sortBids,
  type BidSort,
  type BidStatusFilter,
  BID_STATUS_GROUP_LABELS,
} from "./_lib/view-model";
import type { EnrichedBid } from "./_lib/view-model";

import { BidsTable } from "./_components/BidsTable";
import { BidsFilters } from "./_components/BidsFilters";
import { BidsEmptyState } from "./_components/BidsEmptyState";

const COUNTDOWN_INTERVAL_MS = 60_000;
const DEFAULT_LIMIT = 100;

// ---------------------------------------------------------------------------
// Page entry
// ---------------------------------------------------------------------------

export default function InvestBidsPage() {
  const { address } = useWallet();

  if (!address) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <PageHeading />
        <div
          role="status"
          className="rounded-xl border border-gray-200 bg-white py-16 text-center shadow-sm"
        >
          <h2 className="text-sm font-medium text-gray-900">
            Connect your wallet
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            Connect your wallet to view your bids.
          </p>
        </div>
      </div>
    );
  }

  return <BidsList key={address} investor={address} />;
}

// ---------------------------------------------------------------------------
// Heading
// ---------------------------------------------------------------------------

function PageHeading() {
  return (
    <div className="mb-6 flex flex-col gap-2">
      <h1 className="text-3xl font-extrabold tracking-tight text-gray-900">
        My Bids
      </h1>
      <p className="text-sm text-gray-600">
        All bids you have placed, with live countdowns and position updates.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// BidsList — data-fetching & state
// ---------------------------------------------------------------------------

function BidsList({ investor }: { investor: string }) {
  // Filter / sort state
  const [statusFilter, setStatusFilter] = useState<BidStatusFilter>("all");
  const [sort, setSort] = useState<BidSort>("date_desc");
  const [invoiceFilter, setInvoiceFilter] = useState("");

  // Current time (seconds) — ticked by the shared interval.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Best-bid map, loaded after bids arrive.
  const [bestBidMap, setBestBidMap] = useState<BestBidMap>({});
  const [bestBidLoading, setBestBidLoading] = useState(false);
  const bestBidAbortRef = useRef<AbortController | null>(null);

  // Attempt counter drives refetch.
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => setAttempt((n) => n + 1), []);

  // Fetch the investor's bids.
  const {
    data: bidsResponse,
    loading: bidsLoading,
    error: bidsError,
  } = useApiQuery(["my-bids", investor, attempt], (signal) =>
    listInvestorBids({ investor, limit: DEFAULT_LIMIT, signal })
  );

  // Start / stop the countdown interval; pause when hidden.
  useEffect(() => {
    function startTick() {
      if (intervalRef.current) return;
      intervalRef.current = setInterval(() => {
        if (!document.hidden) setNowMs(Date.now());
      }, COUNTDOWN_INTERVAL_MS);
    }

    function stopTick() {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }

    function handleVisibility() {
      if (document.hidden) {
        stopTick();
      } else {
        // Tab became visible — refresh data and restart timer.
        setNowMs(Date.now());
        refetch();
        startTick();
      }
    }

    startTick();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopTick();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refetch]);

  // Trigger a fresh best-bid batch whenever the bids list changes.
  useEffect(() => {
    if (!bidsResponse?.data?.length) {
      setBestBidMap({});
      return;
    }

    // Cancel any in-flight batch.
    bestBidAbortRef.current?.abort();
    const controller = new AbortController();
    bestBidAbortRef.current = controller;

    const invoiceIds = bidsResponse.data
      .filter((b) => b.status === "Placed")
      .map((b) => b.invoice_id);

    if (invoiceIds.length === 0) {
      setBestBidMap({});
      return;
    }

    setBestBidLoading(true);
    batchFetchBestBids(invoiceIds, controller.signal)
      .then((map) => {
        if (!controller.signal.aborted) {
          setBestBidMap(map);
          setBestBidLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBestBidLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [bidsResponse]);

  // Compute best-bid amounts map (invoice_id -> bid_amount string).
  const bestBidAmounts = useMemo(() => {
    const out: Record<string, string | null | undefined> = {};
    for (const [id, bid] of Object.entries(bestBidMap)) {
      out[id] = bid?.bid_amount ?? null;
    }
    return out;
  }, [bestBidMap]);

  // Enrich, group, filter, sort.
  const enriched = useMemo(
    () => enrichBids(bidsResponse?.data ?? [], nowMs),
    [bidsResponse, nowMs]
  );

  const grouped = useMemo(() => groupBids(enriched), [enriched]);

  const filtered = useMemo(() => {
    let bids: EnrichedBid[];
    if (statusFilter === "all") {
      bids = [
        ...grouped.placed,
        ...grouped.accepted,
        ...grouped.expired,
        ...grouped.withdrawn,
        ...grouped.cancelled,
      ];
    } else {
      bids = grouped[statusFilter];
    }

    if (invoiceFilter.trim()) {
      const q = invoiceFilter.trim().toLowerCase();
      bids = bids.filter((b) => b.invoice_id.toLowerCase().includes(q));
    }

    return sortBids(bids, sort);
  }, [grouped, statusFilter, invoiceFilter, sort]);

  const error =
    bidsError instanceof Error
      ? bidsError.message
      : bidsError
        ? "Failed to load bids"
        : null;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeading />

      <div className="mb-6 flex items-center justify-between gap-4">
        <p className="text-sm text-gray-500">
          {bidsResponse?.data?.length != null && !bidsLoading
            ? `${bidsResponse.data.length} bid${bidsResponse.data.length === 1 ? "" : "s"} total`
            : null}
        </p>
        <Link
          href="/portfolio"
          className="text-sm font-semibold text-blue-700 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          View portfolio →
        </Link>
      </div>

      <BidsFilters
        statusFilter={statusFilter}
        sort={sort}
        invoiceFilter={invoiceFilter}
        onStatusChange={setStatusFilter}
        onSortChange={setSort}
        onInvoiceChange={setInvoiceFilter}
        onRefresh={refetch}
      />

      {error && (
        <div
          role="alert"
          className="mt-6 flex items-center justify-between gap-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={refetch}
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
          >
            Try again
          </button>
        </div>
      )}

      {/* Status-grouped summary chips (visible at a glance) */}
      {!bidsLoading && !error && bidsResponse?.data?.length ? (
        <GroupSummary grouped={grouped} statusFilter={statusFilter} onSelect={setStatusFilter} />
      ) : null}

      <div className="mt-4">
        {!bidsLoading && !error && filtered.length === 0 ? (
          <BidsEmptyState
            statusFilter={statusFilter}
            invoiceFilter={invoiceFilter}
          />
        ) : (
          <BidsTable
            bids={filtered}
            loading={bidsLoading}
            bestBidAmounts={bestBidAmounts}
            bestBidLoading={bestBidLoading}
            nowMs={nowMs}
          />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GroupSummary — status tab strip
// ---------------------------------------------------------------------------

interface GroupSummaryProps {
  grouped: ReturnType<typeof groupBids>;
  statusFilter: BidStatusFilter;
  onSelect: (s: BidStatusFilter) => void;
}

function GroupSummary({ grouped, statusFilter, onSelect }: GroupSummaryProps) {
  const entries: Array<{ key: BidStatusFilter; label: string; count: number }> =
    ([
      { key: "all" as BidStatusFilter, label: "All", count: Object.values(grouped).reduce((s, g) => s + g.length, 0) },
      { key: "placed" as BidStatusFilter, label: BID_STATUS_GROUP_LABELS.placed, count: grouped.placed.length },
      { key: "accepted" as BidStatusFilter, label: BID_STATUS_GROUP_LABELS.accepted, count: grouped.accepted.length },
      { key: "expired" as BidStatusFilter, label: BID_STATUS_GROUP_LABELS.expired, count: grouped.expired.length },
      { key: "withdrawn" as BidStatusFilter, label: BID_STATUS_GROUP_LABELS.withdrawn, count: grouped.withdrawn.length },
      { key: "cancelled" as BidStatusFilter, label: BID_STATUS_GROUP_LABELS.cancelled, count: grouped.cancelled.length },
    ] as Array<{ key: BidStatusFilter; label: string; count: number }>).filter((e) => e.key === "all" || e.count > 0);

  return (
    <nav
      aria-label="Filter bids by status"
      className="mt-6 flex flex-wrap gap-2"
    >
      {entries.map(({ key, label, count }) => {
        const active = statusFilter === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelect(key)}
            aria-pressed={active}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600 ${
              active
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {label}
            <span
              className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
