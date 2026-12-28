import Link from "next/link";
import type { ReactNode } from "react";

export function ReceiptShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8 print:bg-white print:py-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <Link
          href="/business/settlements"
          className="print:hidden inline-flex items-center gap-1 text-sm text-[#2563EB] hover:underline focus:outline-none focus:ring-2 focus:ring-[#2563EB] rounded"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M10 12L6 8l4-4"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Back to settlements
        </Link>
        <h1 className="text-3xl font-bold text-[#0F172A]">
          Settlement Receipt
        </h1>
        {children}
      </div>
    </main>
  );
}
