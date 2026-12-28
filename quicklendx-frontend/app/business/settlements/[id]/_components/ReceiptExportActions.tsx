"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ReceiptViewModel } from "../_lib/view-model";
import { toJsonExport } from "../_lib/view-model";

function ExportButton({
  label,
  icon,
  ariaLabel,
  variant = "secondary",
  onClick,
}: {
  label: string;
  icon: ReactNode;
  ariaLabel: string;
  variant?: "primary" | "secondary";
  onClick: () => Promise<void>;
}) {
  const [state, setState] = useState<"idle" | "loading" | "success" | "error">(
    "idle"
  );
  const styles = {
    primary: "bg-[#2563EB] text-white hover:brightness-110 disabled:opacity-40",
    secondary:
      "border border-[#E2E8F0] text-[#0F172A] bg-white hover:bg-[#F8FAFC] disabled:opacity-40",
  };

  const handleClick = async () => {
    setState("loading");
    try {
      await onClick();
      setState("success");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("error");
      setTimeout(() => setState("idle"), 3000);
    }
  };

  const currentLabel =
    state === "loading"
      ? `${label.includes("PDF") ? "Generating" : "Preparing"}…`
      : state === "success"
        ? "Downloaded"
        : state === "error"
          ? "Failed — Retry"
          : label;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={state === "loading"}
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-1 transition-all ${styles[variant]} disabled:cursor-not-allowed`}
    >
      {state === "loading" ? (
        <svg
          className="animate-spin h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          role="status"
          aria-label={label}
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
          />
        </svg>
      ) : (
        icon
      )}
      {currentLabel}
    </button>
  );
}

function DownloadIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 2v8M5 7l3 3 3-3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2 12h12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ReceiptExportActions({
  viewModel,
}: {
  viewModel: ReceiptViewModel;
}) {
  const [liveMessage, setLiveMessage] = useState("");

  const downloadJSON = async () => {
    const blob = new Blob(
      [JSON.stringify(toJsonExport(viewModel), null, 2)],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${viewModel.id}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setLiveMessage("JSON downloaded.");
    setTimeout(() => setLiveMessage(""), 3000);
  };

  return (
    <>
      <div className="print:hidden flex flex-wrap gap-3">
        <ExportButton
          label="Download PDF"
          ariaLabel={`Download settlement receipt ${viewModel.id} as PDF`}
          variant="primary"
          onClick={async () => {
            throw new Error("PDF generation not yet implemented.");
          }}
          icon={<DownloadIcon />}
        />
        <ExportButton
          label="Download JSON"
          ariaLabel={`Download settlement receipt ${viewModel.id} as JSON`}
          onClick={downloadJSON}
          icon={<DownloadIcon />}
        />
        <ExportButton
          label="Print"
          ariaLabel={`Print settlement receipt ${viewModel.id}`}
          onClick={async () => window.print()}
          icon={
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="3" y="6" width="10" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
              <path d="M5 6V3h6v3M5 10h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          }
        />
        <ExportButton
          label="Email Receipt"
          ariaLabel={`Email settlement receipt ${viewModel.id}`}
          onClick={async () => {
            throw new Error("Email not yet implemented.");
          }}
          icon={
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="2" y="4" width="12" height="9" rx="1" stroke="currentColor" strokeWidth="1.5" />
              <path d="M2 5l6 5 6-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          }
        />
        <Link
          href={`/business/settlements/${viewModel.id}/timeline`}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium border border-[#E2E8F0] text-[#0F172A] bg-white hover:bg-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-1"
        >
          View Timeline
        </Link>
      </div>
      <span aria-live="polite" className="sr-only">
        {liveMessage}
      </span>
    </>
  );
}
