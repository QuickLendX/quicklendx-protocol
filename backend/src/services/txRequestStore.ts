/**
 * Prepared-transaction persistence for the transaction relay (issue #3433).
 *
 * The relay persists every prepared request so that `submit` can prove the
 * signed envelope is byte-for-byte the transaction it simulated, and so
 * `GET /api/v1/tx/:hash` can report the final outcome after polling.
 *
 * Two implementations live here:
 *  - `SqliteTxRequestStore` — production default, backed by the `tx_requests`
 *    table created by migration v021_tx_requests.
 *  - `InMemoryTxRequestStore` — hermetic store for tests and for embedding the
 *    relay without a database handle.
 *
 * The SQLite store resolves `../lib/database` lazily (inside each method) so
 * importing this module never forces a better-sqlite3 load; tests that mount
 * only the relay routes stay free of native database dependencies.
 */

export type TxRequestStatus =
  | "prepared"
  | "submitted"
  | "succeeded"
  | "failed"
  | "expired";

export interface TxSimulationSummary {
  footprint_summary: Record<string, unknown>;
  fee_summary: Record<string, unknown>;
  result_xdr: string | null;
}

export interface TxRequestRecord {
  id: string;
  operation: string;
  args_hash: string;
  source: string;
  unsigned_xdr: string;
  prepared_hash: string;
  tx_hash: string | null;
  status: TxRequestStatus;
  simulation: TxSimulationSummary;
  result: string | null;
  error: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface TxRequestStore {
  insert(record: TxRequestRecord): void;
  findById(id: string): TxRequestRecord | null;
  findByTxHash(txHash: string): TxRequestRecord | null;
  markSubmitted(id: string, txHash: string): boolean;
  markFinal(id: string, status: "succeeded" | "failed", result: string | null, error: string | null): boolean;
  markExpired(id: string): boolean;
  expireOlderThan(nowIso: string): number;
}

const FINAL_STATUSES: ReadonlySet<TxRequestStatus> = new Set(["succeeded", "failed", "expired"]);

export function isFinalTxStatus(status: TxRequestStatus): boolean {
  return FINAL_STATUSES.has(status);
}

// ---------------------------------------------------------------------------
// In-memory store
// ---------------------------------------------------------------------------

export class InMemoryTxRequestStore implements TxRequestStore {
  private readonly byId = new Map<string, TxRequestRecord>();
  private readonly byHash = new Map<string, string>();

  insert(record: TxRequestRecord): void {
    this.byId.set(record.id, { ...record, simulation: cloneSimulation(record.simulation) });
  }

  findById(id: string): TxRequestRecord | null {
    return copyRecord(this.byId.get(id) ?? null);
  }

  findByTxHash(txHash: string): TxRequestRecord | null {
    const id = this.byHash.get(txHash);
    if (!id) return null;
    return copyRecord(this.byId.get(id) ?? null);
  }

  markSubmitted(id: string, txHash: string): boolean {
    const record = this.byId.get(id);
    if (!record || record.status !== "prepared") return false;
    record.status = "submitted";
    record.tx_hash = txHash;
    record.updated_at = new Date().toISOString();
    this.byHash.set(txHash, id);
    return true;
  }

  markFinal(id: string, status: "succeeded" | "failed", result: string | null, error: string | null): boolean {
    const record = this.byId.get(id);
    if (!record || record.status !== "submitted") return false;
    record.status = status;
    record.result = result;
    record.error = error;
    record.updated_at = new Date().toISOString();
    return true;
  }

  markExpired(id: string): boolean {
    const record = this.byId.get(id);
    if (!record || record.status !== "prepared") return false;
    record.status = "expired";
    record.updated_at = new Date().toISOString();
    return true;
  }

  expireOlderThan(nowIso: string): number {
    let expired = 0;
    for (const record of this.byId.values()) {
      if (record.status === "prepared" && record.expires_at <= nowIso) {
        record.status = "expired";
        record.updated_at = nowIso;
        expired++;
      }
    }
    return expired;
  }
}

function cloneSimulation(summary: TxSimulationSummary): TxSimulationSummary {
  return {
    footprint_summary: { ...summary.footprint_summary },
    fee_summary: { ...summary.fee_summary },
    result_xdr: summary.result_xdr,
  };
}

function copyRecord(record: TxRequestRecord | null): TxRequestRecord | null {
  if (!record) return null;
  return { ...record, simulation: cloneSimulation(record.simulation) };
}

// ---------------------------------------------------------------------------
// SQLite store (production default)
// ---------------------------------------------------------------------------

const INSERT_SQL = `
  INSERT INTO tx_requests (
    id, operation, args_hash, source, unsigned_xdr, prepared_hash, tx_hash,
    status, simulation, result, error, expires_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const SELECT_BY_ID_SQL = "SELECT * FROM tx_requests WHERE id = ?";
const SELECT_BY_HASH_SQL = "SELECT * FROM tx_requests WHERE tx_hash = ? ORDER BY created_at DESC LIMIT 1";
const MARK_SUBMITTED_SQL = `
  UPDATE tx_requests
     SET status = 'submitted', tx_hash = ?, updated_at = ?
   WHERE id = ? AND status = 'prepared'
`;
const MARK_FINAL_SQL = `
  UPDATE tx_requests
     SET status = ?, result = ?, error = ?, updated_at = ?
   WHERE id = ? AND status = 'submitted'
`;
const MARK_EXPIRED_SQL = `
  UPDATE tx_requests
     SET status = 'expired', updated_at = ?
   WHERE id = ? AND status = 'prepared'
`;
const EXPIRE_SWEEP_SQL = `
  UPDATE tx_requests
     SET status = 'expired', updated_at = ?
   WHERE status = 'prepared' AND expires_at <= ?
`;

export class SqliteTxRequestStore implements TxRequestStore {
  insert(record: TxRequestRecord): void {
    const stmt = this.statement(INSERT_SQL);
    stmt.run(
      record.id,
      record.operation,
      record.args_hash,
      record.source,
      record.unsigned_xdr,
      record.prepared_hash,
      record.tx_hash,
      record.status,
      JSON.stringify(record.simulation),
      record.result,
      record.error,
      record.expires_at,
      record.created_at,
      record.updated_at,
    );
  }

  findById(id: string): TxRequestRecord | null {
    const row = this.statement(SELECT_BY_ID_SQL).get(id) as Record<string, unknown> | undefined;
    return row ? rowToRecord(row) : null;
  }

  findByTxHash(txHash: string): TxRequestRecord | null {
    const row = this.statement(SELECT_BY_HASH_SQL).get(txHash) as Record<string, unknown> | undefined;
    return row ? rowToRecord(row) : null;
  }

  markSubmitted(id: string, txHash: string): boolean {
    const result = this.statement(MARK_SUBMITTED_SQL).run(txHash, nowIso(), id) as { changes?: number };
    return toChanges(result) > 0;
  }

  markFinal(id: string, status: "succeeded" | "failed", result: string | null, error: string | null): boolean {
    const outcome = this.statement(MARK_FINAL_SQL).run(status, result, error, nowIso(), id) as { changes?: number };
    return toChanges(outcome) > 0;
  }

  markExpired(id: string): boolean {
    const outcome = this.statement(MARK_EXPIRED_SQL).run(nowIso(), id) as { changes?: number };
    return toChanges(outcome) > 0;
  }

  expireOlderThan(nowIsoValue: string): number {
    const outcome = this.statement(EXPIRE_SWEEP_SQL).run(nowIsoValue, nowIsoValue) as { changes?: number };
    return toChanges(outcome);
  }

  /**
   * Resolve the shared prepared-statement cache lazily. `require` is
   * intentional: importing `../lib/database` at module scope would load
   * better-sqlite3 for every consumer of the relay, including tests that never
   * touch the SQLite store.
   */
  private statement(sql: string): any {
    const databaseModule = require("../lib/database") as {
      getPreparedStatement: (sql: string) => any;
    };
    return databaseModule.getPreparedStatement(sql);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function toChanges(result: unknown): number {
  if (result && typeof result === "object") {
    const changes = (result as { changes?: unknown }).changes;
    if (typeof changes === "number" && Number.isFinite(changes)) return changes;
  }
  return 0;
}

function rowToRecord(row: Record<string, unknown>): TxRequestRecord {
  let simulation: TxSimulationSummary = {
    footprint_summary: {},
    fee_summary: {},
    result_xdr: null,
  };
  const rawSimulation = row.simulation;
  if (typeof rawSimulation === "string" && rawSimulation.length > 0) {
    try {
      const parsed = JSON.parse(rawSimulation) as Partial<TxSimulationSummary>;
      simulation = {
        footprint_summary: parsed.footprint_summary ?? {},
        fee_summary: parsed.fee_summary ?? {},
        result_xdr: parsed.result_xdr ?? null,
      };
    } catch {
      // Keep the empty summary; a corrupt JSON blob must never break reads.
    }
  }

  return {
    id: String(row.id),
    operation: String(row.operation),
    args_hash: String(row.args_hash),
    source: String(row.source),
    unsigned_xdr: String(row.unsigned_xdr),
    prepared_hash: String(row.prepared_hash),
    tx_hash: row.tx_hash === null || row.tx_hash === undefined ? null : String(row.tx_hash),
    status: row.status as TxRequestStatus,
    simulation,
    result: row.result === null || row.result === undefined ? null : String(row.result),
    error: row.error === null || row.error === undefined ? null : String(row.error),
    expires_at: String(row.expires_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}
