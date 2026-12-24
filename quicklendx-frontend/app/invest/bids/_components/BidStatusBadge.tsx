import React from "react";
import type { BidStatus } from "../../_lib/view-model";

const STATUS_CONFIG: Record<
  BidStatus,
  { label: string; classes: string; icon: string }
> = {
  Placed: {
    label: "Open",
    icon: "●",
    classes: "bg-blue-50 text-blue-800 border-blue-200",
  },
  Accepted: {
    label: "Accepted",
    icon: "✓",
    classes: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  Expired: {
    label: "Expired",
    icon: "⏱",
    classes: "bg-gray-100 text-gray-600 border-gray-200",
  },
  Withdrawn: {
    label: "Withdrawn",
    icon: "↩",
    classes: "bg-amber-50 text-amber-800 border-amber-200",
  },
  Cancelled: {
    label: "Cancelled",
    icon: "✕",
    classes: "bg-red-50 text-red-700 border-red-200",
  },
};

interface BidStatusBadgeProps {
  status: BidStatus;
  /** When true, overrides the status display to show "Expired" styling. */
  clientExpired?: boolean;
}

export function BidStatusBadge({ status, clientExpired }: BidStatusBadgeProps) {
  const effectiveStatus: BidStatus = clientExpired ? "Expired" : status;
  const { label, icon, classes } = STATUS_CONFIG[effectiveStatus];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </span>
  );
}
