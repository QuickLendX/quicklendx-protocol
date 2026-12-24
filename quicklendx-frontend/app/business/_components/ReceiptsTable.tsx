import Link from "next/link";
import {
  formatAmount,
  type SettlementRow,
  type SettlementTotals,
} from "../_lib/view-model";

const STATUS_LABEL: Record<SettlementRow["status"], string> = {
  Pending: "Pending",
  Processing: "Processing",
  Paid: "Settled",
  Defaulted: "Defaulted",
};

export interface ReceiptsTableProps {
  rows: SettlementRow[];
  totals: SettlementTotals;
}

export function ReceiptsTable({ rows, totals }: ReceiptsTableProps) {
  return (
    <section
      id="receipts"
      aria-labelledby="receipts-heading"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="receipts-heading" className="text-base font-semibold text-gray-900">
          Settlement receipts
        </h2>
        <Link
          href="/business/settlements"
          className="text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          Export CSV
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600">
          No settlements yet. Receipts appear here once an invoice is paid.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">
              Settlement receipts with fees and net payout
            </caption>
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                <th scope="col" className="py-2 pr-4">Date</th>
                <th scope="col" className="py-2 pr-4">Invoice</th>
                <th scope="col" className="py-2 pr-4">Amount</th>
                <th scope="col" className="py-2 pr-4">Fees</th>
                <th scope="col" className="py-2 pr-4">Net payout</th>
                <th scope="col" className="py-2 pr-4">Status</th>
                <th scope="col" className="py-2">Receipt</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-gray-100">
                  <td className="py-2 pr-4 text-gray-700">{row.date}</td>
                  <td className="py-2 pr-4 font-mono text-xs text-gray-700">
                    {row.reference}
                  </td>
                  <td className="py-2 pr-4 text-gray-900">{formatAmount(row.amount)}</td>
                  <td className="py-2 pr-4 text-gray-700">{formatAmount(row.fee)}</td>
                  <td className="py-2 pr-4 font-medium text-gray-900">
                    {formatAmount(row.net)}
                  </td>
                  <td className="py-2 pr-4 text-gray-700">
                    {STATUS_LABEL[row.status]}
                  </td>
                  <td className="py-2">
                    <Link
                      href={`/business/settlements/${encodeURIComponent(row.id)}`}
                      className="text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-gray-200 text-sm font-medium text-gray-900">
                <td className="py-2 pr-4" colSpan={2}>
                  Total this period
                </td>
                <td className="py-2 pr-4">{formatAmount(totals.amount)}</td>
                <td className="py-2 pr-4">{formatAmount(totals.fees)}</td>
                <td className="py-2 pr-4">{formatAmount(totals.net)}</td>
                <td className="py-2 pr-4" colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
