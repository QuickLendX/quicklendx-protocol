/**
 * Central config loader. Validates env vars at startup so the app fails fast
 * with a clear message rather than silently using undefined values.
 *
 * Rules:
 *  - Never log secret values (API keys, tokens).
 *  - All secrets are optional in dev; required in production.
 *  - Consumers import `config`, not `process.env` directly.
 */
import { z } from "zod";

const isProduction = process.env.NODE_ENV === "production";

// Parse an explicit "true" | "false" string. z.coerce.boolean() treats the
// non-empty string "false" as true, which silently enables flags.
const booleanFlag = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalBooleanFlag = booleanFlag.optional();

export const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  TRUST_PROXY: z
    .string()
    .default("loopback")
    .transform((val): boolean | number | string => {
      const trimmed = val.trim();
      if (trimmed === "true") return true;
      if (trimmed === "false") return false;
      if (/^\d+$/.test(trimmed)) return Number(trimmed);
      return trimmed;
    }),
  STELLAR_RPC_URL: z.url().default("https://soroban-testnet.stellar.org"),
  RATE_LIMIT_POINTS: z.coerce.number().int().min(1).default(100),
  RATE_LIMIT_PER_KEY_POINTS: z.coerce.number().int().min(1).default(60),
  RATE_LIMIT_RECONCILIATION_POINTS: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_EXPORT_POINTS: z.coerce.number().int().min(1).default(5),
  EXPORT_MAX_CONCURRENT_PER_KEY: z.coerce.number().int().min(1).default(2),
  EXPORT_DIR: z.string().default(".data/exports"),
  EXPORT_TTL_MS: z.coerce.number().int().min(1).default(3600000), // 1 hour
  ARCHIVE_DIR: z.string().default(".data/archives"),
  ARCHIVE_ENABLED: booleanFlag.default(true),
  RETENTION_ARCHIVE_AUDIT_LOGS: optionalBooleanFlag,
  RETENTION_ARCHIVE_SNAPSHOTS: optionalBooleanFlag,
  EXPOSURE_CAP_PER_INVESTOR_USD: z.coerce.number().int().min(0).default(10000000000), // 10B default

  // Database configuration
  DATABASE_PATH: z.string().default(function () {
    return process.env.NODE_ENV === "production"
      ? "/var/lib/quicklendx/backend.db"
      : ".data/dev.db";
  }),

  // Email configuration
  SMTP_HOST: z.string().trim().min(1).default("smtp.gmail.com"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  FROM_EMAIL: z.email().default("noreply@quicklendx.com"),
  FRONTEND_URL: z.url().default("https://quicklendx.com"),

  // Secrets — required in production, optional elsewhere.
  ADMIN_API_KEY: isProduction
    ? z.string().min(32)
    : z.string().min(32).optional(),
  WEBHOOK_SECRET: isProduction
    ? z.string().min(16)
    : z.string().min(16).optional(),
  EXPORT_SECRET: isProduction
    ? z.string().min(32)
    : z.string().min(32).default("development-only-export-secret-32-chars"),
  SNAPSHOT_HMAC_SECRET: isProduction
    ? z.string().min(32)
    : z.string().min(32).default("development-only-snapshot-hmac-secret-32-chars"),
  NOTIFICATION_LINK_SECRET: isProduction
    ? z.string().min(32)
    : z.string().min(32).default("development-only-notification-link-secret-32-chars"),
  SESSION_SIGNING_SECRET: isProduction
    ? z.string().min(32)
    : z.string().min(32).default("development-only-session-signing-secret-32-chars"),
  AUTH_DOMAIN: z.string().min(1).default("quicklendx.local"),
  RPC_ALLOWED_HOSTS: z.string().default("soroban-testnet.stellar.org,soroban-mainnet.stellar.org,localhost"),
  // Soroban RPC event poller (backend/src/services/eventPoller.ts).
  CONTRACT_ID: z
    .string()
    .regex(/^C[A-Z2-7]{55}$/, "CONTRACT_ID must be a C... contract strkey")
    .optional(),
  EVENT_POLL_ENABLED: booleanFlag.default(false),
  EVENT_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(60_000).default(5000),
  EVENT_POLL_PAGE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(200),
  EVENT_POLL_START_LEDGER: z.coerce.number().int().min(1).optional(),
  RETENTION_RAW_EVENTS_DAYS: z.coerce.number().int().min(1).default(30),
  RETENTION_AUDIT_LOG_DAYS: z.coerce.number().int().min(1).default(90),
  RETENTION_SNAPSHOTS_DAYS: z.coerce.number().int().min(1).default(14),
  RETENTION_BATCH_SIZE: z.coerce.number().int().min(1).max(10000).default(500),
  RETENTION_INTERVAL_MS: z.coerce.number().int().min(60000).default(24 * 60 * 60 * 1000),
  RETENTION_ARCHIVE_DIR: z.string().default(".data/retention-archives"),
  RETENTION_AUDIT_ACTOR: z.string().min(1).default("system:retention-worker"),

  // Alert routing configuration
  ALERT_ROUTES_JSON: z.string().optional(),
  ALERT_DEDUPE_WINDOW_MS: z.coerce.number().int().min(0).default(15 * 60 * 1000), // 15 minutes
  MAX_NOTIFICATION_DEDUP_ENTRIES: z.coerce.number().int().min(1).default(10_000),
  NOTIFICATION_DEDUP_TTL_MS: z.coerce.number().int().min(1).default(24 * 60 * 60 * 1000),
  NOTIFICATION_CLAIM_LEASE_MS: z.coerce.number().int().min(1).default(60_000),
  PAGERDUTY_INTEGRATION_KEY: isProduction
    ? z.string().min(1).optional()
    : z.string().min(1).optional(),
  SLACK_WEBHOOK_URL: isProduction
    ? z.string().url().optional()
    : z.string().url().optional(),
  ALERT_EMAIL_RECIPIENTS: z.string().optional(), // comma-separated emails
});

export type Config = z.infer<typeof configSchema>;

export function load(env: NodeJS.ProcessEnv = process.env): Config {
  const isProd = env.NODE_ENV === "production";
  const emailAlertsEnabled = env.ALERT_EMAIL_RECIPIENTS
    ?.split(",")
    .some((recipient) => recipient.trim().length > 0) ?? false;
  const effectiveSchema = isProd
    ? configSchema.extend({
        NOTIFICATION_LINK_SECRET: z.string().min(32),
        SESSION_SIGNING_SECRET: z.string().min(32),
        ADMIN_API_KEY: z.string().min(32),
        EXPORT_SECRET: z.string().min(32),
        SNAPSHOT_HMAC_SECRET: z.string().min(32),
      })
    : configSchema;

  const result = effectiveSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid configuration: ${fields}`);
  }
  if (isProd && emailAlertsEnabled) {
    const emailResult = z.object({
      SMTP_HOST: z.string().trim().min(1),
      FROM_EMAIL: z.email(),
    }).safeParse(env);
    if (!emailResult.success) {
      const fields = emailResult.error.issues.map((issue) => issue.path.join(".")).join(", ");
      throw new Error(`Invalid configuration: ${fields}`);
    }
  }
  if (result.data.EVENT_POLL_ENABLED && !result.data.CONTRACT_ID) {
    throw new Error("Invalid configuration: CONTRACT_ID");
  }
  if ((result.data.SMTP_USER === undefined) !== (result.data.SMTP_PASS === undefined)) {
    throw new Error("Invalid configuration: SMTP_USER, SMTP_PASS");
  }
  return result.data;
}

export const config = load();

export interface AlertRoute {
  severity: "LOW" | "MEDIUM" | "HIGH";
  channels: ("email" | "slack" | "pagerduty")[];
}

export interface AlertRoutes {
  routes?: AlertRoute[];
}

const ALERT_SEVERITIES = new Set<AlertRoute["severity"]>(["LOW", "MEDIUM", "HIGH"]);
const ALERT_CHANNELS = new Set<AlertRoute["channels"][number]>([
  "email",
  "slack",
  "pagerduty",
]);

function invalidAlertRoutes(): never {
  throw new Error("Invalid ALERT_ROUTES_JSON configuration");
}

export function parseAlertRoutes(raw: string | undefined): AlertRoutes {
  if (!raw) {
    return { routes: undefined };
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return invalidAlertRoutes();
    }

    const routes = (parsed as { routes?: unknown }).routes;
    if (routes === undefined) {
      return { routes: undefined };
    }
    if (!Array.isArray(routes)) {
      return invalidAlertRoutes();
    }

    const seenSeverities = new Set<string>();
    const normalizedRoutes: AlertRoute[] = [];

    routes.forEach((route, index) => {
      if (route === null || typeof route !== "object" || Array.isArray(route)) {
        throw new Error(`route ${index} must be an object`);
      }

      const candidate = route as { severity?: unknown; channels?: unknown };
      if (
        typeof candidate.severity !== "string" ||
        !ALERT_SEVERITIES.has(candidate.severity as AlertRoute["severity"])
      ) {
        throw new Error(`route ${index} has an unsupported severity`);
      }
      if (seenSeverities.has(candidate.severity)) {
        throw new Error(`route ${index} duplicates severity ${candidate.severity}`);
      }
      if (!Array.isArray(candidate.channels) || candidate.channels.length === 0) {
        throw new Error(`route ${index} must define at least one channel`);
      }

      const channels = candidate.channels.map((channel, channelIndex) => {
        if (
          typeof channel !== "string" ||
          !ALERT_CHANNELS.has(channel as AlertRoute["channels"][number])
        ) {
          throw new Error(`route ${index} has an unsupported channel at index ${channelIndex}`);
        }
        return channel as AlertRoute["channels"][number];
      });

      if (new Set(channels).size !== channels.length) {
        throw new Error(`route ${index} contains duplicate channels`);
      }

      seenSeverities.add(candidate.severity);
      normalizedRoutes.push({
        severity: candidate.severity as AlertRoute["severity"],
        channels,
      });
    });

    return { routes: normalizedRoutes };
  } catch (err) {
    // Do not echo the raw environment value: configuration may contain secrets
    // in future route metadata, and startup errors must remain log-safe.
    console.error("Failed to parse ALERT_ROUTES_JSON configuration");
    if (err instanceof Error && err.message === "Invalid ALERT_ROUTES_JSON configuration") {
      throw err;
    }
    return invalidAlertRoutes();
  }
}

export const alertConfig = {
  dedupeWindowMs: config.ALERT_DEDUPE_WINDOW_MS,
  pagerdutyIntegrationKey: config.PAGERDUTY_INTEGRATION_KEY,
  slackWebhookUrl: config.SLACK_WEBHOOK_URL,
  emailRecipients: config.ALERT_EMAIL_RECIPIENTS?.split(",").map((e) => e.trim()) || [],
  routes: parseAlertRoutes(config.ALERT_ROUTES_JSON).routes || [
    { severity: "HIGH", channels: ["pagerduty", "slack"] },
    { severity: "MEDIUM", channels: ["slack", "email"] },
    { severity: "LOW", channels: ["email"] },
  ],
} as const;

export const retentionConfig = {
  rawEventsMs: config.RETENTION_RAW_EVENTS_DAYS * 24 * 60 * 60 * 1000,
  auditLogsMs: config.RETENTION_AUDIT_LOG_DAYS * 24 * 60 * 60 * 1000,
  snapshotsMs: config.RETENTION_SNAPSHOTS_DAYS * 24 * 60 * 60 * 1000,
  batchSize: config.RETENTION_BATCH_SIZE,
  intervalMs: config.RETENTION_INTERVAL_MS,
  archiveDir: config.RETENTION_ARCHIVE_DIR,
  actor: config.RETENTION_AUDIT_ACTOR,
  archiveEnabled: config.ARCHIVE_ENABLED,
  archiveAuditLogs: config.RETENTION_ARCHIVE_AUDIT_LOGS ?? config.ARCHIVE_ENABLED,
  archiveSnapshots: config.RETENTION_ARCHIVE_SNAPSHOTS ?? config.ARCHIVE_ENABLED,
} as const;
