import { z } from "zod";
import { env } from "@/app/lib/env";
import {
  AuditOperationsResponseSchema,
  AuditQueryResponseSchema,
  DeadLettersResponseSchema,
  DriftReportsResponseSchema,
  FeatureFlagsListResponseSchema,
  FeatureFlagUpdateResponseSchema,
  MonitoringCursorSchema,
  MonitoringHealthSchema,
  MonitoringInvariantsSchema,
  MonitoringLatencySchema,
  ReconciliationActionResultSchema,
  ReplayDeadLetterResponseSchema,
  type BackfillRange,
} from "./schemas";

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
  }
}

export interface AdminClientOptions {
  token: string;
  baseUrl?: string;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

function redactToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[REDACTED]");
}

function buildUrl(baseUrl: string, path: string, query?: Record<string, string | number | undefined>): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${normalizedBase}${normalizedPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

export function createAdminClient(options: AdminClientOptions) {
  const {
    token,
    baseUrl = env.NEXT_PUBLIC_API_URL,
    onUnauthorized,
    fetchImpl = fetch,
  } = options;

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    init?: RequestInit & { query?: Record<string, string | number | undefined> }
  ): Promise<T> {
    if (!token || !token.trim()) {
      throw new AdminApiError("Admin bearer token is required", 401, "MISSING_TOKEN");
    }

    const { query, ...fetchInit } = init ?? {};
    const url = buildUrl(baseUrl, path, query);

    const headers = new Headers(fetchInit.headers);
    headers.set("Authorization", `Bearer ${token.trim()}`);
    if (fetchInit.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetchImpl(url, {
      ...fetchInit,
      headers,
      cache: "no-store",
    });

    if (response.status === 401 || response.status === 403) {
      onUnauthorized?.();
      throw new AdminApiError(
        response.status === 401
          ? "Session expired or invalid admin token."
          : "Forbidden: token lacks required admin permissions.",
        response.status
      );
    }

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      let code: string | undefined;
      try {
        const errBody = (await response.json()) as {
          error?: { message?: string; code?: string } | string;
          message?: string;
        };
        if (typeof errBody?.error === "string") {
          message = errBody.error;
        } else if (errBody?.error?.message) {
          message = errBody.error.message;
          code = errBody.error.code;
        } else if (errBody?.message) {
          message = errBody.message;
        }
      } catch {
        // Ignore non-JSON error body
      }
      throw new AdminApiError(redactToken(message, token.trim()), response.status, code);
    }

    const json = await response.json();
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new AdminApiError("Invalid response shape from server.", 502, "SCHEMA_MISMATCH");
    }
    return parsed.data;
  }

  return {
    getHealth: () => request("/admin/monitoring/health", MonitoringHealthSchema),
    getCursor: () => request("/admin/monitoring/cursor", MonitoringCursorSchema),
    getInvariants: () => request("/admin/monitoring/invariants", MonitoringInvariantsSchema),
    getLatency: (windowMs?: number) =>
      request("/admin/monitoring/latency", MonitoringLatencySchema, {
        query: windowMs ? { windowMs } : undefined,
      }),

    getDriftReports: (params?: { limit?: number; cursor?: string }) =>
      request("/admin/reconciliation/reports", DriftReportsResponseSchema, {
        query: params,
      }),
    runReconciliation: () =>
      request("/admin/reconciliation/run", ReconciliationActionResultSchema, {
        method: "POST",
      }),
    triggerBackfill: (range?: BackfillRange) =>
      request("/admin/reconciliation/backfill", ReconciliationActionResultSchema, {
        method: "POST",
        body: range ? JSON.stringify(range) : undefined,
      }),

    listDeadLetters: (params?: { limit?: number; offset?: number }) =>
      request("/admin/webhooks/dead-letters", DeadLettersResponseSchema, {
        query: params,
      }),
    replayDeadLetter: (id: string) =>
      request(
        `/admin/webhooks/dead-letters/${encodeURIComponent(id)}/replay`,
        ReplayDeadLetterResponseSchema,
        { method: "POST" }
      ),

    listFeatureFlags: () => request("/admin/feature-flags", FeatureFlagsListResponseSchema),
    toggleFeatureFlag: (apiKeyId: string, flag: string, enabled: boolean) =>
      request(
        `/admin/feature-flags/${encodeURIComponent(apiKeyId)}/${encodeURIComponent(flag)}`,
        FeatureFlagUpdateResponseSchema,
        {
          method: "PUT",
          body: JSON.stringify({ enabled }),
        }
      ),

    queryAuditLog: (params?: {
      actor?: string;
      operation?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    }) =>
      request("/admin/audit", AuditQueryResponseSchema, {
        query: params,
      }),
    getAuditOperations: () =>
      request("/admin/audit/operations", AuditOperationsResponseSchema),
    exportAuditLog: async (params?: { from?: string; to?: string }): Promise<string> => {
      if (!token || !token.trim()) {
        throw new AdminApiError("Admin bearer token is required", 401, "MISSING_TOKEN");
      }
      const url = buildUrl(baseUrl, "/admin/audit/export", params);
      const response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token.trim()}` },
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) {
        onUnauthorized?.();
        throw new AdminApiError(
          response.status === 401
            ? "Session expired or invalid admin token."
            : "Forbidden: token lacks required admin permissions.",
          response.status
        );
      }
      if (!response.ok) {
        throw new AdminApiError(`Export failed (${response.status})`, response.status);
      }
      return response.text();
    },
  };
}

export type AdminClient = ReturnType<typeof createAdminClient>;
