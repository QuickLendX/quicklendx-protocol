"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ConfirmAction } from "@/app/components/ConfirmAction";
import { useAdminAuth } from "../_lib/AdminAuthContext";
import type { FeatureFlagRecord } from "../_lib/schemas";

export default function AdminFlagsPage() {
  const { client } = useAdminAuth();
  const [flags, setFlags] = useState<FeatureFlagRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const res = await client.listFeatureFlags();
      setFlags(res.flags);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load feature flags.");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async (apiKeyId: string, flag: string, nextEnabled: boolean) => {
    if (!client) return;
    setStatusMessage(null);
    setError(null);
    try {
      await client.toggleFeatureFlag(apiKeyId, flag, nextEnabled);
      setStatusMessage(`Flag ${flag} for ${apiKeyId} set to ${nextEnabled ? "enabled" : "disabled"}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to toggle ${flag}.`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">Feature Flags</h2>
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
          <p className="text-sm text-slate-600">Loading feature flags...</p>
        ) : flags.length === 0 ? (
          <p className="text-sm text-slate-500">No feature flags configured.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-medium uppercase text-slate-500">
                  <th className="py-2 pr-4">API Key ID</th>
                  <th className="py-2 pr-4">Flag</th>
                  <th className="py-2 pr-4">State</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {flags.map((item) => {
                  const apiKeyId = item.api_key_id ?? item.apiKeyId ?? "unknown";
                  const nextEnabled = !item.enabled;
                  return (
                    <tr key={`${apiKeyId}:${item.flag}`}>
                      <td className="py-2 pr-4 font-mono text-xs text-slate-900">{apiKeyId}</td>
                      <td className="py-2 pr-4 font-mono text-xs text-slate-800">{item.flag}</td>
                      <td className="py-2 pr-4 text-xs text-slate-700">
                        {item.enabled ? "Enabled" : "Disabled"}
                      </td>
                      <td className="py-2">
                        <ConfirmAction
                          triggerLabel={nextEnabled ? "Enable" : "Disable"}
                          title={`${nextEnabled ? "Enable" : "Disable"} ${item.flag}`}
                          description={`Change ${item.flag} for API key ${apiKeyId} to ${nextEnabled ? "enabled" : "disabled"}.`}
                          confirmPhrase={`${nextEnabled ? "ENABLE" : "DISABLE"} ${item.flag}`}
                          onConfirm={() => handleToggle(apiKeyId, item.flag, nextEnabled)}
                          destructive={!nextEnabled}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
