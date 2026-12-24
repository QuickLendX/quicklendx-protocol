import Link from "next/link";
import {
  formatCurrency,
  formatPercent,
  type FundingProgressItem,
} from "../_lib/view-model";

export interface FundingProgressProps {
  items: FundingProgressItem[];
  activeCount: number;
}

export function FundingProgress({ items, activeCount }: FundingProgressProps) {
  return (
    <section
      id="funding"
      aria-labelledby="funding-heading"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <h2 id="funding-heading" className="text-base font-semibold text-gray-900">
        Funding progress
      </h2>

      {items.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600">
          No invoices are currently open for funding.
        </p>
      ) : (
        <ul className="mt-3 space-y-4">
          {items.map((item) => (
            <li
              key={item.invoiceId}
              className="rounded-md border border-gray-200 p-3"
              data-testid="funding-progress-item"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link
                  href={`/business/invoices/${encodeURIComponent(item.invoiceId)}`}
                  className="font-mono text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {item.reference}
                </Link>
                <span className="text-sm text-gray-700">
                  Amount {formatCurrency(item.amount, item.currency)}
                </span>
              </div>

              <div className="mt-2 flex items-center gap-3">
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(item.progressPercent)}
                  aria-label={`${item.reference} funding progress`}
                  className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200"
                >
                  <div
                    className="h-full rounded-full bg-blue-600"
                    style={{ width: `${item.progressPercent}%` }}
                  />
                </div>
                <span className="w-16 text-right text-sm font-medium text-gray-900">
                  {formatPercent(item.progressPercent)}
                </span>
              </div>

              <p className="mt-1 text-xs text-gray-600">
                {formatCurrency(item.funded, item.currency)} funded of{" "}
                {formatCurrency(item.amount, item.currency)} target. Remaining{" "}
                {formatCurrency(item.remaining, item.currency)}. {item.dueLabel}.
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Estimated funding confidence {item.confidence}%.{" "}
                {item.estimateLabel}
              </p>
            </li>
          ))}
        </ul>
      )}

      {activeCount > items.length ? (
        <p className="mt-3 text-sm text-gray-600">
          Showing {items.length} of {activeCount} active invoices.{" "}
          <Link
            href="/business/invoices"
            className="text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            Show all
          </Link>
        </p>
      ) : null}
    </section>
  );
}
