"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ConfirmAction } from "@/app/components/ConfirmAction";
import { useAdminAuth } from "../_lib/AdminAuthContext";
import { BackfillRangeSchema, type DriftReport } from "../_lib/schemas";

export default function AdminReconciliationPage() {
  const { client } = useAdminAuth();
  const [reports, setReports] = useState<DriftReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [fromLedger, setFromLedger] = useState("");
  const [toLedger, setToLedger] = useState("");
  const [rangeError, setRangeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const res = await client.getDriftReports({ limit: 50 });
      setReports(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load drift reports.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const validateRange = (): { fromLedger: number; toLedger: number } | undefined => {
    setRangeError(null);
    if (!fromLedger.trim() && !toLedger.trim()) {
      return undefined;
    }
    const parsed = BackfillRangeSchema.safeParse({
      fromLedger: Number(fromLedger),
      toLedger: Number(toLedger),
    });
    if (!parsed.success) {
      setRangeError(parsed.error.issues[0]?.message ?? "Invalid ledger range.");
      return undefined;
    }
    return parsed.data;
  };

  const handleRun = async () => {
    if (!client) return;
    setStatusMessage(null);
    setError(null);
    try {
      await client.runReconciliation();
      setStatusMessage("Reconciliation run completed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reconciliation run failed.");
    }
  };

  const handleBackfill = async () => {
    if (!client) return;
    const range = validateRange();
    if ((fromLedger.trim() || toLedger.trim()) && !range) {
      return;
    }
    setStatusMessage(null);
    setError(null);
    try {
      await client.triggerBackfill(range);
      setStatusMessage("Bounded backfill triggered.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backfill trigger failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-900">Reconciliation</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Refresh
          </button>
          <ConfirmAction
            triggerLabel="Run reconciliation"
            title="Run reconciliation"
            description="This will scan ledger state against the database and generate a new drift report."
            confirmPhrase="RUN RECONCILIATION"
            onConfirm={handleRun}
            destructive={false}
          />
        </div>
      </div>

      {statusMessage && (
        <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {statusMessage}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-900">Trigger Backfill</h3>
        <p className="mt-1 text-xs text-slate-600">
          Optionally specify a ledger range to backfill, or leave blank to use the latest drift report.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="backfill-from" className="block text-xs font-medium text-slate-700">
              From ledger
            </label>
            <input
              id="backfill-from"
              type="number"
              min={0}
              value={fromLedger}
              onChange={(e) => setFromLedger(e.target.value)}
              className="mt-1 w-36 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="backfill-to" className="block text-xs font-medium text-slate-700">
              To ledger
            </label>
            <input
              id="backfill-to"
              type="number"
              min={0}
              value={toLedger}
              onChange={(e) => setToLedger(e.target.value)}
              className="mt-1 w-36 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
            />
          </div>
          <ConfirmAction
            triggerLabel="Trigger backfill"
            title="Trigger bounded backfill"
            description="Backfilling replays missing ledger events into the database. Verify the ledger range before proceeding."
            confirmPhrase="TRIGGER BACKFILL"
            onConfirm={handleBackfill}
          />
        </div>
        {rangeError && (
          <p role="alert" className="mt-2 text-xs text-red-700">
            {rangeError}
          </p>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-900">Drift Reports</h3>
        {loading ? (
          <p className="mt-3 text-sm text-slate-600">Loading drift reports...</p>
        ) : reports.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No drift reports available yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-medium uppercase text-slate-500">
                  <th className="py-2 pr-4">ID</th>
                  <th className="py-2 pr-4">Timestamp</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Drift Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reports.map((report, idx) => (
                  <tr key={report.id ?? String(idx)}>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-900">{report.id ?? "-"}</td>
                    <td className="py-2 pr-4 text-xs text-slate-700">
                      {report.createdAt ?? report.created_at ?? report.timestamp ?? "-"}
                    </td>
                    <td className="py-2 pr-4 text-xs text-slate-700">{report.status ?? "-"}</td>
                    <td className="py-2 font-mono text-xs text-slate-700">{report.driftCount ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
