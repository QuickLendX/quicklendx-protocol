"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ConfirmAction } from "@/app/components/ConfirmAction";
import { useAdminAuth } from "../_lib/AdminAuthContext";
import type { DeadLetterEntry } from "../_lib/schemas";

export default function AdminWebhooksPage() {
  const { client } = useAdminAuth();
  const [entries, setEntries] = useState<DeadLetterEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const res = await client.listDeadLetters({ limit: 50, offset: 0 });
      setEntries(res.dead_letters ?? res.entries ?? res.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load webhook dead letters.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReplay = async (id: string) => {
    if (!client) return;
    setStatusMessage(null);
    setError(null);
    try {
      await client.replayDeadLetter(id);
      setStatusMessage(`Dead letter ${id} replayed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to replay ${id}.`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">Webhooks Dead-Letter Queue</h2>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          Refresh
        </button>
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
        {loading ? (
          <p className="text-sm text-slate-600">Loading dead letters...</p>
        ) : entries.length === 0 ? (
          <p className="text-sm text-slate-500">No dead-letter webhook deliveries found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-medium uppercase text-slate-500">
                  <th className="py-2 pr-4">ID</th>
                  <th className="py-2 pr-4">Event</th>
                  <th className="py-2 pr-4">Attempts</th>
                  <th className="py-2 pr-4">Last Error</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-900">{entry.id}</td>
                    <td className="py-2 pr-4 text-xs text-slate-700">
                      {entry.eventType ?? entry.event_type ?? "-"}
                    </td>
                    <td className="py-2 pr-4 text-xs text-slate-700">{entry.attempts ?? "-"}</td>
                    <td className="py-2 pr-4 text-xs text-slate-600">
                      {entry.lastError ?? entry.last_error ?? "-"}
                    </td>
                    <td className="py-2">
                      <ConfirmAction
                        triggerLabel="Replay"
                        title={`Replay dead letter ${entry.id}`}
                        description="Re-enqueue this webhook delivery once with a fresh attempt count."
                        confirmPhrase={`REPLAY ${entry.id}`}
                        onConfirm={() => handleReplay(entry.id)}
                      />
                    </td>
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
