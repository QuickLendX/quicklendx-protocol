import type Database from "better-sqlite3";

export interface ProjectionEvent {
  id: string;
  txHash: string;
  eventIndex: number;
  ledger: number;
  type: string;
  payload: Record<string, unknown>;
  timestamp?: number;
}

export interface ProjectionContext {
  db: ReturnType<typeof Database>;
  event: ProjectionEvent;
  payload: Record<string, unknown>;
  invoiceId: string;
  timestamp: number;
}

export type Projector = (context: ProjectionContext) => void;

export function stringField(
  payload: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" || typeof value === "bigint") return String(value);
  }
  return undefined;
}

export function numericField(
  payload: Record<string, unknown>,
  fallback: number,
  ...keys: string[]
): number {
  const value = stringField(payload, ...keys);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function requiredField(
  payload: Record<string, unknown>,
  name: string,
  ...aliases: string[]
): string {
  const value = stringField(payload, name, ...aliases);
  if (value === undefined) throw new Error(`Missing required projection field: ${name}`);
  return value;
}
