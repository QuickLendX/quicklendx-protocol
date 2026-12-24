import Link from "next/link";
import {
  PIPELINE_STAGES,
  type PipelineSummary,
} from "../_lib/view-model";

export interface PipelineStripProps {
  summary: PipelineSummary;
}

export function PipelineStrip({ summary }: PipelineStripProps) {
  return (
    <section
      id="pipeline"
      aria-labelledby="pipeline-heading"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <h2 id="pipeline-heading" className="text-base font-semibold text-gray-900">
        Invoice pipeline
      </h2>

      <ol className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {PIPELINE_STAGES.map((stage, index) => {
          const count = summary.counts[stage.id];
          return (
            <li key={stage.id} className="flex items-stretch gap-2">
              <Link
                href={`/business/invoices?status=${stage.filter}`}
                className="flex w-full flex-col rounded-md border border-gray-200 bg-gray-50 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label={`${stage.label}: ${count} invoices`}
              >
                <span className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  {stage.label}
                </span>
                <span className="mt-1 text-xl font-semibold text-gray-900">
                  {count}
                </span>
                <span className="mt-1 text-xs text-gray-600">
                  {stage.description}
                </span>
              </Link>
              {index < PIPELINE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="self-center text-gray-400">
                  →
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      <p className="mt-3 text-sm text-gray-600">
        {summary.total} invoice{summary.total === 1 ? "" : "s"} total
        {summary.complete
          ? ""
          : `, ${summary.total - summary.staged} cancelled and outside the pipeline`}
        .
      </p>
    </section>
  );
}
