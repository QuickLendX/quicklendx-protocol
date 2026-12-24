"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { WalletConnect } from "@/app/components/WalletConnect";
import { useWallet } from "@/app/lib/wallet/WalletProvider";
import { AlertsPanel } from "./_components/AlertsPanel";
import { DisputesPanel } from "./_components/DisputesPanel";
import { FundingProgress } from "./_components/FundingProgress";
import { MetricCard } from "./_components/MetricCard";
import { PipelineStrip } from "./_components/PipelineStrip";
import { ReceiptsTable } from "./_components/ReceiptsTable";
import {
  listInvoiceDisputes,
  listInvoices,
  listSettlements,
  type Dispute,
  type Invoice,
  type Settlement,
} from "./invoices/_lib/data";
import {
  buildAlerts,
  computeMetrics,
  disputeSummary,
  formatAmount,
  formatCurrency,
  formatPercent,
  invoiceRef,
  pipelineSummary,
  fundingProgress,
  settlementRows,
  settlementTotals,
  stageOf,
} from "./_lib/view-model";

/** Bounded reads: the dashboard summarises, it is not the export surface. */
const INVOICE_LIMIT = 100;
const SETTLEMENT_LIMIT = 20;
const DISPUTE_LOOKUPS = 5;

type LoadState = "idle" | "loading" | "ready" | "error";

export default function BusinessDashboardPage() {
  const wallet = useWallet();
  const address = wallet.address;

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async (business: string) => {
    const [invoiceResponse, settlementResponse] = await Promise.all([
      listInvoices({ business, limit: INVOICE_LIMIT }),
      listSettlements({ limit: SETTLEMENT_LIMIT }),
    ]);

    const defaulted = invoiceResponse.data
      .filter((invoice) => invoice.status === "Defaulted")
      .slice(0, DISPUTE_LOOKUPS);

    const disputeResponses = await Promise.all(
      defaulted.map((invoice) =>
        listInvoiceDisputes(invoice.id).catch(() => ({ data: [] as Dispute[] }))
      )
    );

    return {
      invoices: invoiceResponse.data,
      settlements: settlementResponse.data,
      disputes: disputeResponses.flatMap((response) => response.data),
    };
  }, []);

  useEffect(() => {
    if (!address) {
      setLoadState("idle");
      return;
    }

    let cancelled = false;
    setLoadState("loading");
    setErrorMessage(null);

    load(address)
      .then((result) => {
        if (cancelled) return;
        setInvoices(result.invoices);
        setSettlements(result.settlements);
        setDisputes(result.disputes);
        setLoadState("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setErrorMessage(
          error instanceof Error ? error.message : "Could not load your dashboard"
        );
        setLoadState("error");
      });

    return () => {
      cancelled = true;
    };
  }, [address, attempt, load]);

  const now = Date.now();
  const metrics = useMemo(() => computeMetrics(invoices), [invoices]);
  const pipeline = useMemo(() => pipelineSummary(invoices), [invoices]);
  const alerts = useMemo(
    () => buildAlerts(invoices, settlements, now),
    [invoices, settlements, now]
  );
  const progress = useMemo(() => fundingProgress(invoices, now), [invoices, now]);
  const rows = useMemo(() => settlementRows(settlements), [settlements]);
  const totals = useMemo(() => settlementTotals(rows), [rows]);
  const disputesView = useMemo(() => disputeSummary(disputes), [disputes]);
  const disputedInvoices = useMemo(
    () =>
      invoices
        .filter((invoice) => stageOf(invoice) === "disputed")
        .map((invoice) => ({ id: invoice.id, reference: invoiceRef(invoice.id) })),
    [invoices]
  );
  const activeFundingCount = useMemo(
    () =>
      invoices.filter(
        (invoice) => invoice.status === "Funded" || invoice.status === "Verified"
      ).length,
    [invoices]
  );

  if (!address) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="text-2xl font-semibold text-gray-900">Business dashboard</h1>
        <p className="mt-2 text-sm text-gray-600">
          Connect the wallet that owns your invoices to see funding, settlements
          and alerts in one place.
        </p>
        <div className="mt-6">
          <WalletConnect />
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            Business dashboard
          </h1>
          <p className="mt-1 font-mono text-xs text-gray-500">{address}</p>
        </div>
        <Link
          href="/business/settlements"
          className="text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          Settlements
        </Link>
      </header>

      {loadState === "loading" ? (
        <p className="mt-6 text-sm text-gray-600" role="status">
          Loading your dashboard…
        </p>
      ) : null}

      {loadState === "error" ? (
        <div className="mt-6 rounded-md border border-red-300 bg-red-50 p-4">
          <p className="text-sm text-red-800">
            {errorMessage ?? "Could not load your dashboard."}
          </p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="mt-2 text-sm font-medium text-red-900 underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            Try again
          </button>
        </div>
      ) : null}

      {loadState === "ready" ? (
        <>
          <section aria-labelledby="metrics-heading" className="mt-6">
            <h2 id="metrics-heading" className="sr-only">
              At a glance
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <MetricCard
                label="Total invoices"
                value={String(metrics.totalInvoices)}
                context={`${metrics.fundedCount} funded, ${metrics.openCount} open`}
                tooltip="Count of every invoice on this wallet."
                action={{ label: "View all", href: "/business/invoices" }}
              />
              <MetricCard
                label="Total funded"
                value={formatCurrency(metrics.totalFunded, metrics.currency)}
                context={`${formatPercent(
                  metrics.totalInvoices > 0
                    ? (metrics.fundedCount / metrics.totalInvoices) * 100
                    : 0
                )} of invoices funded`}
                tooltip="Sum of invoice amounts whose status is Funded or Paid. The API does not expose a partial funded amount, so a funded invoice counts at face value."
                action={{ label: "Breakdown", href: "/business/invoices?status=Funded" }}
              />
              <MetricCard
                label="Pending funding"
                value={formatCurrency(metrics.pendingFunding, metrics.currency)}
                context={`${formatPercent(metrics.pendingFundingPercent)} of pipeline value, ${metrics.openCount} invoices`}
                tooltip="Sum of invoices in Pending or Verified status, which are not funded yet."
                action={{ label: "View pipeline", href: "#pipeline" }}
              />
              <MetricCard
                label="Expected payout"
                value={formatCurrency(metrics.expectedPayout, metrics.currency)}
                context={`Fees of ${formatAmount(metrics.fees)} already deducted`}
                tooltip={`Net cash: funded amount minus the ${(0.03 * 100).toFixed(0)}% platform fee.`}
              />
              <MetricCard
                label="Avg time to fund"
                value={
                  metrics.avgTimeToFundDays === null
                    ? "No data yet"
                    : `${metrics.avgTimeToFundDays.toFixed(1)} days`
                }
                context="Median from upload to funding"
                tooltip="Median of (updated_at - created_at) in days for invoices that reached Funded or Paid. It is an approximation: the API stamps updated_at on any change, not only on funding."
              />
              <MetricCard
                label="Active disputes"
                value={String(metrics.activeDisputes)}
                context={`${formatPercent(metrics.disputePercent)} of invoices`}
                tooltip="Count of invoices in Defaulted status. Dispute reasons are never shown here."
                tone={metrics.activeDisputes > 0 ? "critical" : "default"}
                action={{ label: "View details", href: "#disputes" }}
              />
            </div>
          </section>

          <div className="mt-4 space-y-4">
            <AlertsPanel alerts={alerts} />
            <PipelineStrip summary={pipeline} />
            <FundingProgress items={progress} activeCount={activeFundingCount} />
            <ReceiptsTable rows={rows} totals={totals} />
            <DisputesPanel summary={disputesView} disputedInvoices={disputedInvoices} />
          </div>
        </>
      ) : null}
    </main>
  );
}
