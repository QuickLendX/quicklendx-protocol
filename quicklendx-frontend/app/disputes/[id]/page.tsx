"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { formatAtomicAmount } from "@/app/business/invoices/_lib/math";
import { getInvoiceStatusMeta } from "@/app/components/invoice-status";
import { DisputeStatusChip } from "../_components/DisputeStatusChip";
import { DisputeTimeline } from "../_components/DisputeTimeline";
import {
  buildDisputeListItem,
  buildDisputeTimeline,
  formatUtcDate,
  getDashboardInvoiceHref,
  getResolutionView,
  hasUserResponded,
  isFinalDispute,
  roleLabel,
  sanitizeEvidence,
  type DisputeWithInvoice,
} from "../_lib/view-model";
import {
  fetchDisputeDetailForWallet,
  isAbortError,
} from "@/app/lib/api/disputes";
import { useWallet } from "@/app/lib/wallet/WalletProvider";

type LoadState = "loading" | "ready" | "forbidden" | "not_found" | "error";

interface ReadyData {
  entry: DisputeWithInvoice;
  portfolioInvoiceIds: string[];
  nowMs: number;
}

function formatAmount(amount: string, currency: string): string {
  if (!amount || !/^-?\d+$/.test(amount.trim())) {
    return "Amount unavailable";
  }
  return `${formatAtomicAmount(amount, 7)} ${currency || "USDC"}`;
}

export default function DisputeDetailPage() {
  const params = useParams<{ id?: string | string[] }>();
  const rawId = params?.id;
  const disputeId = Array.isArray(rawId) ? rawId[0] || "" : rawId || "";

  const wallet = useWallet();
  const isConnected =
    wallet.state === "CONNECTED" && Boolean(wallet.address?.trim());
  const walletAddress = wallet.address?.trim() || "";

  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [readyData, setReadyData] = useState<ReadyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!isConnected || !walletAddress) return;

    if (!disputeId) {
      setLoadState("not_found");
      return;
    }

    const controller = new AbortController();
    setLoadState("loading");
    setError(null);
    setReadyData(null);

    fetchDisputeDetailForWallet(walletAddress, disputeId, {
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.status === "ok") {
          setReadyData({
            entry: result.item,
            portfolioInvoiceIds: result.rolePortfolioInvoiceIds,
            nowMs: Date.now(),
          });
          setLoadState("ready");
        } else if (result.status === "forbidden") {
          setLoadState("forbidden");
        } else {
          setLoadState("not_found");
        }
      })
      .catch((err: unknown) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(
          err instanceof Error ? err.message : "Failed to load dispute."
        );
        setLoadState("error");
      });

    return () => controller.abort();
  }, [isConnected, walletAddress, disputeId, reloadToken]);

  const view = useMemo(() => {
    if (!readyData) return null;
    const item = buildDisputeListItem(readyData.entry, walletAddress, {
      portfolioInvoiceIds: readyData.portfolioInvoiceIds,
      nowMs: readyData.nowMs,
    });
    if (!item) return null;
    return {
      item,
      timeline: buildDisputeTimeline(item.dispute),
      evidence: sanitizeEvidence(item.dispute),
      resolution: getResolutionView(item.dispute),
    };
  }, [readyData, walletAddress]);

  if (!isConnected) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:py-12 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <h1 className="text-2xl font-bold text-[#0F172A] sm:text-3xl">
            Dispute details
          </h1>
          <section
            aria-label="Wallet connection required"
            className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm"
          >
            <h2 className="text-lg font-semibold text-[#0F172A]">
              Connect your wallet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
              Connect the wallet associated with the invoice to view this
              dispute.
            </p>
          </section>
        </div>
      </main>
    );
  }

  if (loadState === "not_found") {
    return notFound();
  }

  if (loadState === "loading") {
    return (
      <main className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:py-12 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl space-y-4">
          <h1 className="text-2xl font-bold text-[#0F172A] sm:text-3xl">
            Dispute details
          </h1>
          <div
            role="status"
            aria-busy="true"
            aria-live="polite"
            className="space-y-4"
          >
            <div className="h-32 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            <div className="h-24 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            <div className="h-40 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            <span className="sr-only">Loading dispute…</span>
          </div>
        </div>
      </main>
    );
  }

  if (loadState === "forbidden") {
    return (
      <main className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:py-12 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <div data-testid="dispute-access-denied">
            <section
              role="alert"
              aria-labelledby="dispute-access-heading"
              className="rounded-xl border border-[#E2E8F0] bg-white p-8 shadow-sm"
            >
              <h1
                id="dispute-access-heading"
                className="text-xl font-semibold text-[#0F172A]"
              >
                You do not have access to this dispute
              </h1>
              <p className="mt-2 text-sm text-[#475569]">
                Only the business and the investor associated with the invoice
                can view its dispute. Connect the wallet that is a party to the
                invoice, or return to your own disputes.
              </p>
              <Link
                href="/disputes"
                className="mt-5 inline-block rounded-md bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
              >
                Back to disputes
              </Link>
            </section>
          </div>
        </div>
      </main>
    );
  }

  if (loadState === "error" || !view) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:py-12 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          <Link
            href="/disputes"
            className="inline-block text-sm font-medium text-[#2563EB] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2563EB] rounded"
          >
            ← Back to disputes
          </Link>
          <section
            role="alert"
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
          >
            <span>Error: {error || "Failed to load dispute."}</span>
            <button
              type="button"
              onClick={() => setReloadToken((value) => value + 1)}
              className="rounded-md border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            >
              Retry
            </button>
          </section>
        </div>
      </main>
    );
  }

  const { item, timeline, evidence, resolution } = view;
  const { dispute, invoice, invoiceSummary, deadline, statusMeta, role } = item;
  const invoiceStatusMeta = getInvoiceStatusMeta(invoice.status);
  const respondHref = `/disputes/${encodeURIComponent(dispute.id)}/respond`;
  const final = isFinalDispute(dispute);
  const responded = hasUserResponded(dispute);

  return (
    <main
      data-testid="dispute-detail"
      className="min-h-screen bg-[#F8FAFC] py-8 px-4 sm:py-12 sm:px-6 lg:px-8"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        <Link
          href="/disputes"
          className="inline-block rounded text-sm font-medium text-[#2563EB] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
        >
          ← Back to disputes
        </Link>

        {/* Dispute header */}
        <header
          className={`rounded-xl border border-[#E2E8F0] border-l-4 ${statusMeta.railClass} bg-white p-6 shadow-sm`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Dispute
              </p>
              <h1 className="mt-1 break-all text-2xl font-bold text-[#0F172A]">
                Dispute #{dispute.id}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DisputeStatusChip status={item.status} meta={statusMeta} />
              {item.actionNeeded && (
                <span
                  data-testid="action-needed"
                  className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800"
                >
                  Action needed
                </span>
              )}
            </div>
          </div>

          <p className="mt-4 text-sm text-[#475569]">
            <span className="font-medium text-[#0F172A]">Reason:</span>{" "}
            {dispute.reason?.trim() || "No reason provided."}
          </p>

          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-[#475569]">
            <p>You are the {roleLabel(role).toLowerCase()} on this invoice.</p>
            <p>Opened {formatUtcDate(dispute.created_at)}</p>
          </div>

          {deadline.label && (
            <div className="mt-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Response deadline
              </p>
              <p className={`mt-1 text-sm font-medium ${deadline.textClass}`}>
                {deadline.label}
              </p>
              {deadline.kind === "overdue" && (
                <p className="mt-1 text-sm text-rose-800">
                  The response deadline has passed.
                </p>
              )}
            </div>
          )}
        </header>

        {/* Invoice summary (no debtor PII) */}
        <section
          aria-labelledby="invoice-summary-heading"
          className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm"
        >
          <h2
            id="invoice-summary-heading"
            className="text-lg font-semibold text-[#0F172A]"
          >
            Invoice summary
          </h2>
          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Invoice
              </dt>
              <dd className="break-all">
                <Link
                  href={getDashboardInvoiceHref(role, invoice.id)}
                  className="text-[#2563EB] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2563EB] rounded"
                >
                  {invoice.id}
                </Link>
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Amount
              </dt>
              <dd className="text-[#0F172A]">
                {formatAmount(invoiceSummary.amount, invoiceSummary.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Invoice status
              </dt>
              <dd>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${invoiceStatusMeta?.badgeClass ?? "border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]"}`}
                >
                  {invoiceStatusMeta?.label ?? invoice.status}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Invoice due date
              </dt>
              <dd className="text-[#0F172A]">
                {formatUtcDate(invoiceSummary.dueDateMs)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Category
              </dt>
              <dd className="text-[#0F172A]">
                {invoiceSummary.category || "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Description
              </dt>
              <dd className="text-[#0F172A]">
                {invoiceSummary.description || "—"}
              </dd>
            </div>
          </dl>
        </section>

        {/* Lifecycle timeline */}
        <section
          aria-labelledby="dispute-timeline-heading"
          className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm"
        >
          <h2
            id="dispute-timeline-heading"
            className="text-lg font-semibold text-[#0F172A]"
          >
            Timeline
          </h2>
          <div className="mt-4" data-testid="dispute-timeline">
            <DisputeTimeline entries={timeline} />
          </div>
        </section>

        {/* Evidence: file name, type and hash only */}
        <section
          aria-labelledby="dispute-evidence-heading"
          className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm"
        >
          <h2
            id="dispute-evidence-heading"
            className="text-lg font-semibold text-[#0F172A]"
          >
            Evidence
          </h2>
          {evidence.length === 0 ? (
            <p className="mt-3 text-sm text-[#64748B]">
              No evidence has been attached.
            </p>
          ) : (
            <ul
              className="mt-4 space-y-3"
              data-testid="evidence-list"
              aria-label="Attached evidence"
            >
              {evidence.map((file, index) => (
                <li
                  key={`${file.fileName}-${file.fileHash}-${index}`}
                  data-testid="evidence-item"
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-sm"
                >
                  <p className="break-all font-medium text-[#0F172A]">
                    {file.fileName}
                  </p>
                  <p className="mt-1 text-[#475569]">
                    Type: {file.fileType}
                  </p>
                  <p className="mt-1 break-all text-[#475569]">
                    Hash:{" "}
                    <code className="font-mono text-xs text-[#0F172A]">
                      {file.fileHash || "—"}
                    </code>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Resolution outcome and finality */}
        {resolution && (
          <section
            aria-labelledby="resolution-outcome-heading"
            className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm"
            data-testid="resolution-outcome"
          >
            <h2
              id="resolution-outcome-heading"
              className="text-lg font-semibold text-[#0F172A]"
            >
              Resolution outcome
            </h2>
            <p className="mt-3 text-base font-semibold text-[#0F172A]">
              {resolution.heading}
            </p>
            <p className="mt-1 text-sm text-[#475569]">
              Outcome: {resolution.outcomeLabel}
            </p>
            {resolution.note && (
              <p className="mt-3 text-sm text-[#475569]">{resolution.note}</p>
            )}
            <p
              data-testid="resolution-finality"
              className="mt-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm font-medium text-[#0F172A]"
            >
              {resolution.finalityMessage}
            </p>
          </section>
        )}

        {/* Response call to action */}
        <section
          aria-labelledby="respond-heading"
          className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm"
        >
          <h2
            id="respond-heading"
            className="text-lg font-semibold text-[#0F172A]"
          >
            Respond to this dispute
          </h2>
          {item.canRespond ? (
            <>
              <p className="mt-2 text-sm text-[#475569]">
                You can submit a response with supporting evidence or a
                settlement option while the dispute is active.
                {item.actionNeeded && deadline.exactLabel
                  ? ` Your response is due by ${deadline.exactLabel}.`
                  : ""}
              </p>
              <Link
                href={respondHref}
                data-testid="respond-cta"
                className="mt-4 inline-flex items-center justify-center rounded-md bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
              >
                Respond to dispute
              </Link>
            </>
          ) : final ? (
            <>
              <p className="mt-2 text-sm font-medium text-[#0F172A]">
                Responses are closed
              </p>
              <p className="mt-1 text-sm text-[#475569]">
                This dispute is closed. The recorded decision is final and
                cannot be changed.
              </p>
            </>
          ) : responded ? (
            <>
              <p className="mt-2 text-sm font-medium text-[#0F172A]">
                Your response has been submitted
              </p>
              <p className="mt-1 text-sm text-[#475569]">
                No further action is needed at this time.
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm font-medium text-[#0F172A]">
                You cannot respond to this dispute at this time
              </p>
              <p className="mt-1 text-sm text-[#475569]">
                {deadline.kind === "overdue"
                  ? "The response deadline has passed. Responses are no longer accepted."
                  : "Responses are available to the other party while the dispute is active and the response deadline has not passed."}
              </p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
