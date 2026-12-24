import React from "react";
import Link from "next/link";
import { formatAtomicAmount } from "@/app/business/invoices/_lib/math";
import { DisputeStatusChip } from "./DisputeStatusChip";
import {
  formatUtcDate,
  roleLabel,
  type DisputeListItem,
} from "../_lib/view-model";

export interface DisputeListItemRowProps {
  item: DisputeListItem;
}

function formatAmount(amount: string, currency: string): string {
  if (!amount || !/^-?\d+$/.test(amount.trim())) {
    return "Amount unavailable";
  }
  return `${formatAtomicAmount(amount, 7)} ${currency}`;
}

export function DisputeListItemRow({ item }: DisputeListItemRowProps) {
  const { dispute, invoiceSummary, statusMeta, deadline, actionNeeded } = item;

  return (
    <article
      data-testid="dispute-row"
      data-dispute-id={dispute.id}
      data-status={item.status}
      className={`rounded-xl border border-[#E2E8F0] border-l-4 ${statusMeta.railClass} bg-white p-5 shadow-sm transition-shadow hover:shadow-md`}
    >
      <Link
        href={item.href}
        className="block rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-all text-base font-semibold text-[#0F172A]">
              Dispute #{dispute.id}
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              {dispute.reason?.trim() || "No reason provided."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DisputeStatusChip status={item.status} meta={statusMeta} />
            {actionNeeded && (
              <span
                data-testid="action-needed"
                className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800"
              >
                Action needed
              </span>
            )}
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
              Invoice
            </dt>
            <dd className="break-all text-[#0F172A]">{invoiceSummary.id}</dd>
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
              Your role
            </dt>
            <dd className="text-[#0F172A]">{roleLabel(item.role)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
              Filed
            </dt>
            <dd className="text-[#0F172A]">
              {formatUtcDate(dispute.created_at)}
            </dd>
          </div>
          {deadline.label && (
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                Response deadline
              </dt>
              <dd className={deadline.textClass}>{deadline.label}</dd>
            </div>
          )}
        </dl>

        {actionNeeded && deadline.exactLabel && (
          <p className="mt-3 text-sm font-medium text-rose-800">
            Your response is due by {deadline.exactLabel}.
          </p>
        )}

        <span className="mt-4 inline-block text-sm font-medium text-[#2563EB]">
          View dispute →
        </span>
      </Link>
    </article>
  );
}

export default DisputeListItemRow;
