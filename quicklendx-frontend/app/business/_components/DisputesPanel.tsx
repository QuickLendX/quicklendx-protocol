import Link from "next/link";
import {
  disputeStatusLabel,
  type DisputeSummary,
} from "../_lib/view-model";

export interface DisputesPanelProps {
  summary: DisputeSummary;
  /** Invoices in the disputed stage, so a default with no dispute row still shows. */
  disputedInvoices: Array<{ id: string; reference: string }>;
}

export function DisputesPanel({ summary, disputedInvoices }: DisputesPanelProps) {
  const hasContent = summary.items.length > 0 || disputedInvoices.length > 0;

  return (
    <section
      id="disputes"
      aria-labelledby="disputes-heading"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <h2 id="disputes-heading" className="text-base font-semibold text-gray-900">
        Disputes and defaults
      </h2>

      {!hasContent ? (
        <p className="mt-3 text-sm text-gray-600">No active disputes.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {summary.items.map((item) => (
            <li
              key={item.id}
              className="rounded-md border border-gray-200 p-3"
              data-testid="dispute-item"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link
                  href={`/business/invoices/${encodeURIComponent(item.invoiceId)}`}
                  className="font-mono text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {item.reference}
                </Link>
                <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800">
                  {disputeStatusLabel(item.status)}
                </span>
              </div>
              <p className="mt-1 text-xs text-gray-600">
                Opened {item.opened}
                {item.hasReason
                  ? ". The stated reason is shown on the invoice detail page."
                  : "."}
              </p>
            </li>
          ))}

          {disputedInvoices
            .filter(
              (invoice) =>
                !summary.items.some((item) => item.invoiceId === invoice.id)
            )
            .map((invoice) => (
              <li
                key={invoice.id}
                className="rounded-md border border-gray-200 p-3"
                data-testid="dispute-item"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link
                    href={`/business/invoices/${encodeURIComponent(invoice.id)}`}
                    className="font-mono text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {invoice.reference}
                  </Link>
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                    Defaulted
                  </span>
                </div>
                <p className="mt-1 text-xs text-gray-600">
                  No dispute record was returned for this invoice; treat the
                  default status as authoritative until it is resolved.
                </p>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
