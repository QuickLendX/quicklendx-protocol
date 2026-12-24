import React from "react";
import type { DisputeStatusMeta } from "../_lib/view-model";
import { getDisputeStatusMeta } from "../_lib/view-model";

export interface DisputeStatusChipProps {
  status: string;
  meta?: DisputeStatusMeta;
  className?: string;
}

/**
 * Status chip using the same colour semantics as the invoice status badges:
 * amber for waiting/attention, blue for in progress, emerald for settled,
 * rose for adverse/closed.
 */
export function DisputeStatusChip({
  status,
  meta,
  className = "",
}: DisputeStatusChipProps) {
  const resolved = meta ?? getDisputeStatusMeta(status);
  return (
    <span
      data-testid="dispute-status-chip"
      data-status={resolved.status}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${resolved.badgeClass} ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${resolved.dotClass}`}
      />
      {resolved.label}
    </span>
  );
}

export default DisputeStatusChip;
