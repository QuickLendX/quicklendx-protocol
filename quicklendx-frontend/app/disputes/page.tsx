"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FreshnessBanner } from "@/app/components/FreshnessBanner";
import { DisputeFilters } from "./_components/DisputeFilters";
import { DisputeListItemRow } from "./_components/DisputeListItemRow";
import {
  buildDisputeListItems,
  filterDisputeListItems,
  parseDisputeFilter,
  type DisputeFilter,
  type DisputeListItem,
} from "./_lib/view-model";
import {
  fetchDisputesForWallet,
  isAbortError,
  type UserDisputesSnapshot,
} from "@/app/lib/api/disputes";
import { useWallet } from "@/app/lib/wallet/WalletProvider";

const DisputesListView: React.FC = () => {
  const wallet = useWallet();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlFilter = parseDisputeFilter(searchParams?.get("status"));
  const [selectedFilter, setSelectedFilter] =
    useState<DisputeFilter>(urlFilter);

  const [items, setItems] = useState<DisputeListItem[]>([]);
  const [snapshot, setSnapshot] = useState<UserDisputesSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    setSelectedFilter(urlFilter);
  }, [urlFilter]);

  const isConnected =
    wallet.state === "CONNECTED" && Boolean(wallet.address?.trim());
  const walletAddress = wallet.address?.trim() || "";

  useEffect(() => {
    if (!isConnected || !walletAddress) {
      setItems([]);
      setSnapshot(null);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchDisputesForWallet(walletAddress, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setSnapshot(result);
        setItems(
          buildDisputeListItems(result.items, walletAddress, {
            portfolioInvoiceIds: result.portfolioInvoiceIds,
          })
        );
      })
      .catch((err: unknown) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(
          err instanceof Error ? err.message : "Failed to load disputes."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [isConnected, walletAddress, reloadToken]);

  const handleSelectFilter = useCallback(
    (nextFilter: DisputeFilter) => {
      setSelectedFilter(nextFilter);
      try {
        const params = new URLSearchParams(searchParams?.toString() || "");
        if (nextFilter === "All") {
          params.delete("status");
        } else {
          params.set("status", nextFilter);
        }
        const qs = params.toString();
        const targetUrl = `${pathname || "/disputes"}${qs ? `?${qs}` : ""}`;
        router?.replace?.(targetUrl);
      } catch {
        // Safe fallback when router/searchParams are unavailable in tests.
      }
    },
    [pathname, router, searchParams]
  );

  const filteredItems = useMemo(
    () => filterDisputeListItems(items, selectedFilter),
    [items, selectedFilter]
  );

  const activeCount = useMemo(
    () => items.filter((item) => item.actionNeeded).length,
    [items]
  );

  return (
    <main className="min-h-screen bg-[#F8FAFC] py-8 sm:py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <h1 className="text-2xl font-bold text-[#0F172A] sm:text-3xl">
            Disputes
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Review disputes on your invoices, track response deadlines, and see
            what has been decided.
          </p>
        </header>

        {!isConnected ? (
          <section
            aria-label="Wallet connection required"
            className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm"
          >
            <h2 className="text-lg font-semibold text-[#0F172A]">
              Connect your wallet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
              Connect the wallet associated with your invoices to view disputes
              where you are the business or the investor.
            </p>
          </section>
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <DisputeFilters
                active={selectedFilter}
                onChange={handleSelectFilter}
              />
              {!loading && !error && items.length > 0 && (
                <p
                  aria-live="polite"
                  className="text-sm text-[#64748B]"
                  data-testid="dispute-count"
                >
                  Showing {filteredItems.length} of {items.length}{" "}
                  {items.length === 1 ? "dispute" : "disputes"}
                  {activeCount > 0
                    ? ` · ${activeCount} ${
                        activeCount === 1 ? "needs" : "need"
                      } action`
                    : ""}
                </p>
              )}
            </div>

            {snapshot?.freshness && (
              <FreshnessBanner freshness={snapshot.freshness} />
            )}
            {snapshot?.isStale && (
              <p
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
              >
                Showing cached dispute data. Refresh before taking action.
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-4 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
              >
                <span>Error: {error}</span>
                <button
                  type="button"
                  onClick={() => setReloadToken((value) => value + 1)}
                  className="rounded-md border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <div
                role="status"
                aria-busy="true"
                aria-live="polite"
                aria-label="Loading disputes"
                className="space-y-4"
              >
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="h-40 animate-pulse rounded-xl border border-[#E2E8F0] bg-white p-5"
                  >
                    <div className="h-4 w-1/3 rounded bg-[#E2E8F0]" />
                    <div className="mt-3 h-3 w-2/3 rounded bg-[#E2E8F0]" />
                    <div className="mt-6 h-3 w-1/2 rounded bg-[#E2E8F0]" />
                  </div>
                ))}
                <span className="sr-only">Loading disputes…</span>
              </div>
            ) : error ? null : items.length === 0 ? (
              <section
                aria-label="No disputes"
                className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm"
              >
                <h2 className="text-lg font-semibold text-[#0F172A]">
                  No disputes to show
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
                  You have no active disputes at this time. When a dispute is
                  opened on one of your invoices, it will appear here.
                </p>
              </section>
            ) : filteredItems.length === 0 ? (
              <section
                aria-label="No matching disputes"
                className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm"
              >
                <h2 className="text-lg font-semibold text-[#0F172A]">
                  No disputes match this filter
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
                  Try another status filter to see the rest of your disputes.
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectFilter("All")}
                  className="mt-4 rounded-md bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
                >
                  Show all disputes
                </button>
              </section>
            ) : (
              <div className="space-y-4" data-testid="dispute-list">
                {filteredItems.map((item) => (
                  <DisputeListItemRow key={item.key} item={item} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
};

export default function DisputesPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#F8FAFC] py-12 px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-5xl">
            <p className="text-sm text-[#64748B]">Loading disputes…</p>
          </div>
        </main>
      }
    >
      <DisputesListView />
    </Suspense>
  );
}
