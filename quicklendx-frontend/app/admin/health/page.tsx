"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAdminAuth } from "../_lib/AdminAuthContext";
import type {
  MonitoringCursor,
  MonitoringHealth,
  MonitoringInvariants,
  MonitoringLatency,
} from "../_lib/schemas";

export default function AdminHealthPage() {
  const { client } = useAdminAuth();
  const [health, setHealth] = useState<MonitoringHealth | null>(null);
  const [cursor, setCursor] = useState<MonitoringCursor | null>(null);
  const [invariants, setInvariants] = useState<MonitoringInvariants | null>(null);
  const [latency, setLatency] = useState<MonitoringLatency | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const [h, c, inv, lat] = await Promise.all([
        client.getHealth(),
        client.getCursor(),
        client.getInvariants(),
        client.getLatency(),
      ]);
      setHealth(h);
      setCursor(c);
      setInvariants(inv);
      setLatency(lat);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system health.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return <p className="text-sm text-slate-600">Loading system health...</p>;
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      >
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">System Health</h2>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          Refresh
        </button>
      </div>

      {health && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Overall</p>
            <p className="mt-1 text-xl font-semibold text-slate-900">{health.status}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Status Service</p>
            <p className="mt-1 text-xl font-semibold text-slate-900">{health.statusService}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Webhook Queue</p>
            <p className="mt-1 text-xl font-semibold text-slate-900">{health.webhookQueue}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Invariants</p>
            <p className="mt-1 text-xl font-semibold text-slate-900">{health.invariants}</p>
          </div>
        </section>
      )}

      {cursor && (
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">Indexer Cursor</h3>
          <dl className="mt-3 grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-500">Last Indexed Ledger</dt>
              <dd className="mt-1 font-mono text-base font-medium text-slate-900">
                {cursor.lastIndexedLedger}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Current Ledger</dt>
              <dd className="mt-1 font-mono text-base font-medium text-slate-900">
                {cursor.currentLedger}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Ingest Lag</dt>
              <dd className="mt-1 font-mono text-base font-medium text-slate-900">
                {cursor.ingestLag} ledgers
              </dd>
            </div>
          </dl>
        </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-900">Invariant Counters</h3>
        {invariants ? (
          <pre className="mt-3 overflow-x-auto rounded bg-slate-50 p-3 text-xs text-slate-800">
            {JSON.stringify(invariants, null, 2)}
          </pre>
        ) : (
          <p className="mt-2 text-sm text-slate-500">No invariant data available.</p>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-900">Route Latency (p50 / p95 / p99)</h3>
        {latency && latency.routes.length > 0 ? (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-medium uppercase text-slate-500">
                  <th className="py-2 pr-4">Route</th>
                  <th className="py-2 pr-4">Count</th>
                  <th className="py-2 pr-4">p50 (ms)</th>
                  <th className="py-2 pr-4">p95 (ms)</th>
                  <th className="py-2">p99 (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {latency.routes.map((row) => (
                  <tr key={row.route}>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-900">{row.route}</td>
                    <td className="py-2 pr-4 text-slate-700">{row.count}</td>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-700">{row.p50 ?? "-"}</td>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-700">{row.p95 ?? "-"}</td>
                    <td className="py-2 font-mono text-xs text-slate-700">{row.p99 ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-500">No latency samples recorded in the current window.</p>
        )}
      </section>
    </div>
  );
}
