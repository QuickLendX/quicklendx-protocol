"use client";

import React from "react";
import {
  DISPUTE_FILTERS,
  DISPUTE_FILTER_LABELS,
  type DisputeFilter,
} from "../_lib/view-model";

export interface DisputeFiltersProps {
  active: DisputeFilter;
  onChange: (filter: DisputeFilter) => void;
}

export function DisputeFilters({ active, onChange }: DisputeFiltersProps) {
  return (
    <nav aria-label="Dispute status filters">
      <div className="flex flex-wrap gap-2">
        {DISPUTE_FILTERS.map((filter) => {
          const isActive = filter === active;
          return (
            <button
              key={filter}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChange(filter)}
              className={
                isActive
                  ? "rounded-full border border-[#2563EB] bg-[#2563EB] px-3.5 py-1.5 text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
                  : "rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2"
              }
            >
              {DISPUTE_FILTER_LABELS[filter]}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export default DisputeFilters;
