"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdminAuth } from "../_lib/AdminAuthContext";
import type { AuditEntry } from "../_lib/schemas";

export default function AdminAuditPage() {
  const { client } = useAdminAuth();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [actor, setActor] = useState("");
  const [operation, setOperation] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const res = await client.queryAuditLog({
        actor: actor.trim() || undefined,
        operation: operation.trim() || undefined,
        limit: 50,
        offset: 0,
      });
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log.");
    } finally {
      setLoading(false);
    }
  }, [client, actor, operation]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async () => {
    if (!client) return;
    setExporting(true);
    setError(null);
    try {
      const ndjson = await client.exportAuditLog();
      const blob = new Blob([ndjson], { type: "application/x-ndjson" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `audit-export-${new Date().toISOString().slice(0, 10)}.ndjson`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export audit log.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-900">Audit Log</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {exporting ? "Exporting..." : "Export NDJSON"}
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4"
      >
        <div>
          <label htmlFor="audit-actor" className="block text-xs font-medium text-slate-700">
            Actor
          </label>
          <input
            id="audit-actor"
            type="text"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            placeholder="Filter by actor"
            className="mt-1 w-48 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="audit-operation" className="block text-xs font-medium text-slate-700">
            Operation
          </label>
          <input
            id="audit-operation"
            type="text"
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
            placeholder="Filter by operation"
            className="mt-1 w-48 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900"
          />
        </div>
        <button
          type="submit"
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
        >
          Apply filters
        </button>
      </form>

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        {loading ? (
          <p className="text-sm text-slate-600">Loading audit log...</p>
        ) : entries.length === 0 ? (
          <p className="text-sm text-slate-500">No audit entries match the current filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-medium uppercase text-slate-500">
                  <th className="py-2 pr-4">Timestamp</th>
                  <th className="py-2 pr-4">Actor</th>
                  <th className="py-2 pr-4">Operation</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry, idx) => (
                  <tr key={entry.id ?? String(idx)}>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-700">
                      {entry.timestamp ?? "-"}
                    </td>
                    <td className="py-2 pr-4 text-xs text-slate-900">{entry.actor ?? "-"}</td>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-800">
                      {entry.operation ?? entry.action ?? "-"}
                    </td>
                    <td className="py-2 text-xs text-slate-700">{entry.status ?? "-"}</td>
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
