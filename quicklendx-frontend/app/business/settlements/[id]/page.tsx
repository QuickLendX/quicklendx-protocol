"use client";

import { notFound, useParams } from "next/navigation";
import Link from "next/link";
import { useWallet } from "@/app/lib/wallet/WalletProvider";
import { isHexId } from "../../../lib/ids";
import { ReceiptSkeleton } from "./ReceiptSkeleton";
import { ReceiptExportActions } from "./_components/ReceiptExportActions";
import { ReceiptParties } from "./_components/ReceiptParties";
import { ReceiptShell } from "./_components/ReceiptShell";
import { ReceiptSummary } from "./_components/ReceiptSummary";
import { useSettlementReceipt } from "./_lib/useSettlementReceipt";

export default function SettlementReceiptPage() {
  const params = useParams();
  const settlementId = isHexId(params?.id) ? params.id : null;
  const { address, connect } = useWallet();
  const receipt = useSettlementReceipt(settlementId, address);

  if (!settlementId) {
    notFound();
  }

  if (!address) {
    return (
      <ReceiptShell>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-center shadow-sm space-y-4">
          <h2 className="text-xl font-bold text-[#0F172A]">
            Connect Wallet to View Receipt
          </h2>
          <p className="text-sm text-[#64748B] max-w-md mx-auto">
            Please connect your Stellar wallet to view this settlement receipt.
          </p>
          <button
            type="button"
            onClick={() => void connect()}
            className="inline-flex items-center px-4 py-2 bg-[#2563EB] text-white rounded-md text-sm font-medium hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-1"
          >
            Connect Wallet
          </button>
        </div>
      </ReceiptShell>
    );
  }

  if (receipt.status === "loading") {
    return (
      <ReceiptShell>
        <ReceiptSkeleton />
      </ReceiptShell>
    );
  }

  if (receipt.status === "not-found") {
    return (
      <ReceiptShell>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-center shadow-sm space-y-4">
          <h2 className="text-xl font-bold text-[#0F172A]">Receipt not found</h2>
          <p className="text-sm text-[#64748B]">
            The requested settlement receipt could not be found.
          </p>
          <Link
            href="/business/settlements"
            className="inline-flex items-center px-4 py-2 bg-[#2563EB] text-white rounded-md text-sm font-medium hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-1"
          >
            Back to Settlements
          </Link>
        </div>
      </ReceiptShell>
    );
  }

  if (receipt.status === "error") {
    return (
      <ReceiptShell>
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-lg p-6 space-y-4 text-red-700"
        >
          <h2 className="text-lg font-bold">Error Loading Receipt</h2>
          <p className="text-sm">{receipt.message}</p>
          <button
            type="button"
            onClick={receipt.retry}
            className="inline-flex items-center px-4 py-2 bg-red-600 text-white rounded-md text-sm font-medium hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-1"
          >
            Retry
          </button>
        </div>
      </ReceiptShell>
    );
  }

  if (receipt.status === "unauthorized") {
    return (
      <ReceiptShell>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-center shadow-sm space-y-4">
          <h2 className="text-xl font-bold text-[#0F172A]">
            You don&apos;t have access to this receipt.
          </h2>
          <p className="text-sm text-[#64748B]">
            Only the participating parties (business, payer, or recipient) can
            view this settlement receipt.
          </p>
        </div>
      </ReceiptShell>
    );
  }

  if (receipt.status !== "ready") {
    return null;
  }

  const { viewModel } = receipt;

  return (
    <ReceiptShell>
      <ReceiptSummary viewModel={viewModel} />
      <ReceiptParties viewModel={viewModel} />
      <ReceiptExportActions viewModel={viewModel} />
      <div className="hidden print:block mt-8 pt-4 border-t border-[#E2E8F0] text-xs text-[#64748B]">
        <p>Confidential — for authorised account holder only.</p>
        <p>
          Printed on{" "}
          {new Date().toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
          })}
        </p>
      </div>
    </ReceiptShell>
  );
}
