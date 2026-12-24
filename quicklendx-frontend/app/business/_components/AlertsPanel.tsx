"use client";

import Link from "next/link";
import { useState } from "react";
import type { DashboardAlert } from "../_lib/view-model";
import { MAX_VISIBLE_ALERTS } from "../_lib/view-model";

const SEVERITY_STYLES: Record<
  DashboardAlert["severity"],
  { badge: string; label: string; border: string }
> = {
  urgent: {
    badge: "bg-red-100 text-red-800",
    label: "Urgent",
    border: "border-l-4 border-l-red-500",
  },
  warning: {
    badge: "bg-orange-100 text-orange-800",
    label: "Warning",
    border: "border-l-4 border-l-orange-400",
  },
  info: {
    badge: "bg-yellow-100 text-yellow-900",
    label: "Action",
    border: "border-l-4 border-l-yellow-400",
  },
  success: {
    badge: "bg-green-100 text-green-800",
    label: "Done",
    border: "border-l-4 border-l-green-500",
  },
};

export interface AlertsPanelProps {
  alerts: DashboardAlert[];
}

export function AlertsPanel({ alerts }: AlertsPanelProps) {
  const [dismissed, setDismissed] = useState<string[]>([]);

  const visible = alerts.filter((alert) => !dismissed.includes(alert.id));
  const shown = visible.slice(0, MAX_VISIBLE_ALERTS);
  const hiddenCount = visible.length - shown.length;

  return (
    <section
      id="alerts"
      aria-labelledby="alerts-heading"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <h2 id="alerts-heading" className="text-base font-semibold text-gray-900">
        Alerts and next actions
      </h2>

      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600">
          Nothing needs your attention right now.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {shown.map((alert) => {
            const style = SEVERITY_STYLES[alert.severity];
            return (
              <li
                key={alert.id}
                className={`flex flex-col gap-2 rounded-md bg-gray-50 p-3 ${style.border}`}
                data-testid="dashboard-alert"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${style.badge}`}
                    >
                      {style.label}
                    </span>
                    <p className="mt-1 text-sm font-medium text-gray-900">
                      {alert.title}
                    </p>
                    <p className="text-sm text-gray-600">{alert.detail}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={alert.href}
                    className="text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {alert.actionLabel}
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDismissed((prev) => [...prev, alert.id])}
                    className="text-sm text-gray-500 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    Dismiss
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hiddenCount > 0 ? (
        <p className="mt-3 text-sm text-gray-500">
          {hiddenCount} more alert{hiddenCount === 1 ? "" : "s"}
        </p>
      ) : null}
    </section>
  );
}
