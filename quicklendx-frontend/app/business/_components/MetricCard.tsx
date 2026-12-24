import Link from "next/link";

export interface MetricCardProps {
  label: string;
  value: string;
  context?: string;
  /** Hover text carrying the calculation, per the spec's tooltip rule. */
  tooltip: string;
  action?: { label: string; href: string };
  tone?: "default" | "warning" | "critical";
}

const TONE_CLASS: Record<NonNullable<MetricCardProps["tone"]>, string> = {
  default: "border-gray-200",
  warning: "border-amber-300",
  critical: "border-red-300",
};

export function MetricCard({
  label,
  value,
  context,
  tooltip,
  action,
  tone = "default",
}: MetricCardProps) {
  return (
    <div
      className={`flex h-full flex-col justify-between rounded-lg border bg-white p-4 shadow-sm ${TONE_CLASS[tone]}`}
      title={tooltip}
      data-testid="metric-card"
    >
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
          {label}
        </p>
        <p className="mt-2 text-2xl font-semibold text-gray-900">{value}</p>
        {context ? (
          <p className="mt-1 text-sm text-gray-600">{context}</p>
        ) : null}
      </div>
      {action ? (
        <Link
          href={action.href}
          className="mt-3 inline-block text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}
