import React from "react";
import { TimelineList } from "@/app/business/invoices/_components/InvoiceTimeline";
import type { DisputeTimelineEntry } from "../_lib/view-model";

export interface DisputeTimelineProps {
  entries: DisputeTimelineEntry[];
}

/**
 * Chronological dispute lifecycle timeline. Entries are already ordered and
 * de-duplicated by `buildDisputeTimeline`; this component only renders them
 * with the shared invoice timeline styling.
 */
export function DisputeTimeline({ entries }: DisputeTimelineProps) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-[#64748B]">
        No timeline events have been recorded yet.
      </p>
    );
  }

  return (
    <TimelineList
      events={entries.map((entry) => ({
        id: entry.id,
        label: entry.label,
        description: entry.description,
        timestamp: entry.timestamp,
      }))}
    />
  );
}

export default DisputeTimeline;
