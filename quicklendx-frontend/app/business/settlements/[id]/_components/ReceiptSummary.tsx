import Link from "next/link";
import { truncateAddress } from "../../../../lib/ids";
import type { ReceiptViewModel } from "../_lib/view-model";
import { CopyButton } from "../../../../components/CopyButton";

const STATUS_CLASSES: Record<ReceiptViewModel["status"], string> = {
  Paid: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Pending: "bg-amber-50 text-amber-700 border-amber-200",
  Processing: "bg-blue-50 text-blue-700 border-blue-200",
  Defaulted: "bg-red-50 text-red-700 border-red-200",
};

function formatDisplayDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
      timeZoneName: "short",
    });
  } catch {
    return iso;
  }
}

function Block({
  title,
  children,
}: {
  title: string;
  children: import("react").ReactNode;
}) {
  return (
    <section className="bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_3px_rgba(0,0,0,0.1)] p-6">
      <h2 className="text-xs font-semibold text-[#64748B] uppercase tracking-wider mb-4">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: import("react").ReactNode;
}) {
  return (
    <div className="flex justify-between items-baseline py-1.5 border-b border-[#E2E8F0] last:border-0">
      <dt className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
        {label}
      </dt>
      <dd className="text-sm text-[#0F172A] text-right">{children}</dd>
    </div>
  );
}

export function ReceiptSummary({
  viewModel,
}: {
  viewModel: ReceiptViewModel;
}) {
  return (
    <>
      <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-mono text-sm text-[#64748B]">
            <span>#{truncateAddress(viewModel.id)}</span>
            <CopyButton
              value={viewModel.id}
              label="Copy full receipt ID to clipboard"
            />
          </div>
          <p className="text-sm text-[#64748B]">
            {formatDisplayDate(viewModel.settlementDate)}
          </p>
        </div>
        <span
          className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium border ${STATUS_CLASSES[viewModel.status]}`}
        >
          {viewModel.statusLabel}
        </span>
      </header>

      <Block title="Invoice Details">
        <dl className="space-y-0">
          <Row label="Invoice ID">
            <Link
              href={`/business/invoices/${viewModel.invoice.id}`}
              className="text-[#2563EB] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2563EB] rounded"
            >
              {viewModel.invoice.id}
            </Link>
          </Row>
          <Row label="Invoice Amount">
            <span className="font-mono">
              {viewModel.invoice.amount} {viewModel.invoice.currency}
            </span>
          </Row>
          <Row label="Due Date">{formatDisplayDate(viewModel.invoice.dueDate)}</Row>
          {viewModel.invoice.category && (
            <Row label="Category">{viewModel.invoice.category}</Row>
          )}
          <Row label="Description">{viewModel.invoice.description}</Row>
        </dl>
      </Block>
    </>
  );
}
