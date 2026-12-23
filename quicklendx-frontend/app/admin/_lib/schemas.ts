import { z } from "zod";

export const SubHealthStatusSchema = z.enum(["ok", "degraded", "unavailable"]);
export const OverallHealthStatusSchema = z.enum([
  "ok",
  "degraded",
  "unavailable",
  "maintenance",
]);

export const MonitoringHealthSchema = z.object({
  status: OverallHealthStatusSchema,
  statusService: SubHealthStatusSchema,
  webhookQueue: SubHealthStatusSchema,
  invariants: SubHealthStatusSchema,
  timestamp: z.string(),
});
export type MonitoringHealth = z.infer<typeof MonitoringHealthSchema>;

export const MonitoringCursorSchema = z.object({
  lastIndexedLedger: z.number(),
  currentLedger: z.number(),
  ingestLag: z.number(),
  timestamp: z.string(),
});
export type MonitoringCursor = z.infer<typeof MonitoringCursorSchema>;

export const MonitoringInvariantsSchema = z.union([
  z.object({
    message: z.string(),
    timestamp: z.string(),
  }),
  z.record(z.string(), z.unknown()),
]);
export type MonitoringInvariants = z.infer<typeof MonitoringInvariantsSchema>;

export const RouteLatencySchema = z.object({
  route: z.string(),
  count: z.number(),
  p50: z.number().nullable(),
  p95: z.number().nullable(),
  p99: z.number().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  windowMs: z.number(),
});

export const MonitoringLatencySchema = z.object({
  routes: z.array(RouteLatencySchema),
  windowMs: z.number(),
  totalRoutes: z.number(),
  maxRoutes: z.number(),
  overflowed: z.boolean(),
  generatedAt: z.string(),
});
export type MonitoringLatency = z.infer<typeof MonitoringLatencySchema>;

export const DriftReportSchema = z
  .object({
    id: z.string().optional(),
    timestamp: z.string().optional(),
    createdAt: z.string().optional(),
    created_at: z.string().optional(),
    status: z.string().optional(),
    driftCount: z.number().optional(),
    hasDrift: z.boolean().optional(),
  })
  .passthrough();
export type DriftReport = z.infer<typeof DriftReportSchema>;

export const DriftReportsResponseSchema = z.object({
  data: z.array(DriftReportSchema),
  pagination: z.object({
    limit: z.number(),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  }),
});
export type DriftReportsResponse = z.infer<typeof DriftReportsResponseSchema>;

export const ReconciliationActionResultSchema = z
  .object({
    id: z.string().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .passthrough();
export type ReconciliationActionResult = z.infer<
  typeof ReconciliationActionResultSchema
>;

export const BackfillRangeSchema = z
  .object({
    fromLedger: z.number().int().nonnegative(),
    toLedger: z.number().int().nonnegative(),
  })
  .refine((data) => data.toLedger >= data.fromLedger, {
    message: "End ledger must be greater than or equal to start ledger",
    path: ["toLedger"],
  });
export type BackfillRange = z.infer<typeof BackfillRangeSchema>;

export const DeadLetterEntrySchema = z
  .object({
    id: z.string(),
    eventType: z.string().optional(),
    event_type: z.string().optional(),
    targetUrl: z.string().optional(),
    target_url: z.string().optional(),
    attempts: z.number().optional(),
    status: z.string().optional(),
    lastError: z.string().nullable().optional(),
    last_error: z.string().nullable().optional(),
    createdAt: z.string().optional(),
    created_at: z.string().optional(),
    replayedAt: z.string().nullable().optional(),
    replayed_at: z.string().nullable().optional(),
  })
  .passthrough();
export type DeadLetterEntry = z.infer<typeof DeadLetterEntrySchema>;

export const DeadLettersResponseSchema = z.object({
  dead_letters: z.array(DeadLetterEntrySchema).optional(),
  entries: z.array(DeadLetterEntrySchema).optional(),
  data: z.array(DeadLetterEntrySchema).optional(),
  pagination: z.object({
    limit: z.number(),
    offset: z.number(),
    total: z.number(),
    hasMore: z.boolean(),
  }),
  total: z.number().optional(),
});
export type DeadLettersResponse = z.infer<typeof DeadLettersResponseSchema>;

export const ReplayDeadLetterResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  dead_letter: DeadLetterEntrySchema,
  delivery: z.record(z.string(), z.unknown()).optional(),
});
export type ReplayDeadLetterResponse = z.infer<
  typeof ReplayDeadLetterResponseSchema
>;

export const FeatureFlagRecordSchema = z
  .object({
    api_key_id: z.string().optional(),
    apiKeyId: z.string().optional(),
    flag: z.string(),
    enabled: z.boolean(),
    updated_by: z.string().optional(),
    updatedBy: z.string().optional(),
    updated_at: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .passthrough();
export type FeatureFlagRecord = z.infer<typeof FeatureFlagRecordSchema>;

export const FeatureFlagsListResponseSchema = z.object({
  flags: z.array(FeatureFlagRecordSchema),
});
export type FeatureFlagsListResponse = z.infer<
  typeof FeatureFlagsListResponseSchema
>;

export const FeatureFlagUpdateResponseSchema = z.object({
  flag: FeatureFlagRecordSchema,
});
export type FeatureFlagUpdateResponse = z.infer<
  typeof FeatureFlagUpdateResponseSchema
>;

export const AuditEntrySchema = z
  .object({
    id: z.string().optional(),
    timestamp: z.string().optional(),
    actor: z.string().optional(),
    operation: z.string().optional(),
    action: z.string().optional(),
    resource: z.string().optional(),
    status: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const AuditQueryResponseSchema = z.object({
  entries: z.array(AuditEntrySchema),
  total: z.number().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});
export type AuditQueryResponse = z.infer<typeof AuditQueryResponseSchema>;

export const AuditOperationsResponseSchema = z.object({
  operations: z.array(z.string()),
});
export type AuditOperationsResponse = z.infer<
  typeof AuditOperationsResponseSchema
>;
