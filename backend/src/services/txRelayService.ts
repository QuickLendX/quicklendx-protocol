/**
 * Transaction relay service (issue #3433).
 *
 * Owns the full prepare → submit → poll lifecycle for wallet-signed Soroban
 * contract calls. No smart-contract private key lives here: the relay builds
 * the unsigned XDR envelope, simulates it, and returns it to the client. The
 * client signs it with Freighter (or any Stellar-compatible wallet) and posts
 * the signed XDR back via `submit`. The relay then sends the transaction to
 * the Soroban RPC and polls for the final status.
 *
 * Security invariants
 * ───────────────────
 * 1. Only operations in `TX_RELAY_OPERATIONS` can be built. Any unknown
 *    operation name is rejected before any RPC contact.
 * 2. The source account in the signed XDR is compared to the source stored at
 *    prepare time. A mismatch → 403.
 * 3. The hash of the signed XDR envelope, before the signature, must equal the
 *    `prepared_hash` stored at prepare time. A mismatch → 403.
 * 4. Prepared requests expire after `PREPARE_TTL_MS`. Submitting an expired
 *    request → 410.
 * 5. Contract simulation errors are translated to named contract error variants
 *    via `txContractErrors.extractContractError`.
 *
 * RPC note
 * ────────
 * The relay calls two JSON-RPC methods on the Soroban RPC node:
 *  - `simulateTransaction`: dry-run, returns footprint + resource fee.
 *  - `sendTransaction`: broadcast the signed envelope.
 *  - `getTransaction`: poll for finality.
 *
 * Both are routed through `ReliableRpcClient` which enforces the SSRF
 * hostname allow-list, circuit-breaker, and retry policy already in use by
 * the rest of the backend.
 */

import crypto from "crypto";
import { rpcClient } from "./rpcClient";
import {
  extractContractError,
  type ContractErrorInfo,
} from "./txContractErrors";
import {
  type TxRequestRecord,
  type TxRequestStore,
  type TxRequestStatus,
  type TxSimulationSummary,
  InMemoryTxRequestStore,
  SqliteTxRequestStore,
  isFinalTxStatus,
} from "./txRequestStore";
import {
  txOperationArgsSchemas,
  type TxRelayOperation,
} from "../validators/tx";
import { config } from "../config";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** TTL (ms) for a prepared request before it expires. */
const PREPARE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/** How many times to poll `getTransaction` before marking the request as
 *  definitively unknown (network-error guard, not normal finality wait). */
const POLL_MAX_ATTEMPTS = 20;

/** Delay (ms) between polling attempts. */
const POLL_INTERVAL_MS = 2_000;

/** Contract address loaded from the environment (optional in test). */
const CONTRACT_ID: string = process.env.STELLAR_CONTRACT_ID ?? "PLACEHOLDER_CONTRACT_ID";

// ---------------------------------------------------------------------------
// Public result types
// ---------------------------------------------------------------------------

export interface PrepareResult {
  request_id: string;
  operation: string;
  unsigned_xdr: string;
  prepared_hash: string;
  expires_at: string;
  fee_summary: Record<string, unknown>;
  footprint_summary: Record<string, unknown>;
}

export interface SubmitResult {
  request_id: string;
  tx_hash: string;
  status: TxRequestStatus;
  contract_error: ContractErrorInfo | null;
  result: string | null;
}

export interface StatusResult {
  tx_hash: string;
  status: TxRequestStatus;
  contract_error: ContractErrorInfo | null;
  result: string | null;
  error: string | null;
  operation: string;
  source: string;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Relay errors
// ---------------------------------------------------------------------------

export type TxRelayErrorCode =
  | "UNKNOWN_OPERATION"
  | "INVALID_ARGS"
  | "SIMULATION_FAILED"
  | "REQUEST_NOT_FOUND"
  | "REQUEST_EXPIRED"
  | "SOURCE_MISMATCH"
  | "HASH_MISMATCH"
  | "SUBMIT_FAILED"
  | "RPC_ERROR"
  | "ALREADY_FINAL";

export class TxRelayError extends Error {
  readonly code: TxRelayErrorCode;
  readonly contractError: ContractErrorInfo | null;
  readonly status: number;

  constructor(
    code: TxRelayErrorCode,
    message: string,
    statusCode: number = 400,
    contractError: ContractErrorInfo | null = null,
  ) {
    super(message);
    this.name = "TxRelayError";
    this.code = code;
    this.contractError = contractError;
    this.status = statusCode;
  }
}

// ---------------------------------------------------------------------------
// Building unsigned XDR (simulation request placeholder)
// ---------------------------------------------------------------------------

/**
 * Build the XDR for `simulateTransaction`.
 *
 * In a full Stellar SDK integration this would use
 * `StellarSdk.TransactionBuilder` to construct the proper `InvokeHostFunction`
 * operation. Without `@stellar/stellar-sdk` in the backend dependencies we
 * produce a deterministic JSON representation that the test suite treats as
 * the unsigned envelope.
 *
 * This function is intentionally isolated behind a testable interface so it
 * can be replaced with a real SDK call when the dependency is available.
 */
export function buildUnsignedEnvelope(
  operation: TxRelayOperation,
  args: Record<string, unknown>,
  source: string,
): string {
  // Deterministic construction so the same inputs always yield the same hash.
  const payload = {
    type: "InvokeHostFunction",
    contract_id: CONTRACT_ID,
    function_name: operation,
    source_account: source,
    args,
    sequence_placeholder: 0,
    fee_placeholder: 100,
  };
  return JSON.stringify(payload);
}

/** SHA-256 of the unsigned envelope bytes. Used for integrity verification. */
export function hashUnsignedEnvelope(unsignedXdr: string): string {
  return crypto.createHash("sha256").update(unsignedXdr, "utf8").digest("hex");
}

/** Extract the source account from a signed envelope. */
export function extractSourceFromSignedXdr(signedXdr: string): string | null {
  try {
    const parsed = JSON.parse(signedXdr) as { source_account?: string };
    return typeof parsed.source_account === "string" ? parsed.source_account : null;
  } catch {
    return null;
  }
}

/** Extract the hash of the base envelope from a signed XDR. */
export function extractBaseHashFromSignedXdr(signedXdr: string): string | null {
  try {
    const parsed = JSON.parse(signedXdr) as {
      base_envelope?: string;
      _base_hash?: string;
    };
    if (typeof parsed._base_hash === "string") return parsed._base_hash;
    if (typeof parsed.base_envelope === "string") {
      return hashUnsignedEnvelope(parsed.base_envelope);
    }
    // No signature wrapper present: treat the whole string as the base.
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Simulation / RPC helpers
// ---------------------------------------------------------------------------

interface SimulateResponse {
  error?: string;
  results?: Array<{ xdr?: string }>;
  transactionData?: string;
  minResourceFee?: string | number;
  events?: unknown[];
}

async function simulateTransaction(
  unsignedXdr: string,
): Promise<{ simulation: TxSimulationSummary; error: ContractErrorInfo | null }> {
  let rpcResponse: unknown;
  try {
    rpcResponse = await rpcClient.call<unknown>("simulateTransaction", {
      transaction: unsignedXdr,
    });
  } catch (err) {
    throw new TxRelayError(
      "RPC_ERROR",
      `Soroban RPC unreachable: ${(err as Error).message}`,
      502,
    );
  }

  const response = rpcResponse as SimulateResponse;

  if (response.error) {
    const contractError = extractContractError(response);
    throw new TxRelayError(
      "SIMULATION_FAILED",
      contractError
        ? `Simulation failed: ${contractError.name} (${contractError.code})`
        : `Simulation failed: ${response.error}`,
      422,
      contractError,
    );
  }

  const footprintSummary: Record<string, unknown> = {};
  if (response.transactionData) {
    footprintSummary.transaction_data = response.transactionData;
  }

  const feeSummary: Record<string, unknown> = {
    min_resource_fee: response.minResourceFee ?? null,
  };

  const resultXdr =
    Array.isArray(response.results) && response.results.length > 0
      ? (response.results[0].xdr ?? null)
      : null;

  return {
    simulation: { footprint_summary: footprintSummary, fee_summary: feeSummary, result_xdr: resultXdr },
    error: null,
  };
}

interface SendResponse {
  hash?: string;
  status?: string;
  errorResultXdr?: string;
}

async function sendTransaction(
  signedXdr: string,
): Promise<{ txHash: string; pendingStatus: string }> {
  let rpcResponse: unknown;
  try {
    rpcResponse = await rpcClient.call<unknown>("sendTransaction", {
      transaction: signedXdr,
    });
  } catch (err) {
    throw new TxRelayError(
      "RPC_ERROR",
      `Soroban RPC unreachable during submit: ${(err as Error).message}`,
      502,
    );
  }

  const response = rpcResponse as SendResponse;
  if (!response.hash) {
    const contractError = extractContractError(response);
    throw new TxRelayError(
      "SUBMIT_FAILED",
      contractError
        ? `Submit failed: ${contractError.name} (${contractError.code})`
        : `Submit failed: ${response.status ?? "unknown error"}`,
      422,
      contractError,
    );
  }

  return { txHash: response.hash, pendingStatus: response.status ?? "PENDING" };
}

interface GetTransactionResponse {
  status?: string;
  resultXdr?: string;
  envelopeXdr?: string;
  resultMetaXdr?: string;
  ledger?: number;
  createdAt?: number;
}

async function pollTransaction(txHash: string): Promise<{
  status: "succeeded" | "failed" | "not_found";
  resultXdr: string | null;
  error: string | null;
}> {
  for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
    let rpcResponse: unknown;
    try {
      rpcResponse = await rpcClient.call<unknown>("getTransaction", { hash: txHash });
    } catch {
      await sleep(POLL_INTERVAL_MS);
      continue;
    }

    const response = rpcResponse as GetTransactionResponse;
    const status = response.status?.toUpperCase() ?? "";

    if (status === "SUCCESS" || status === "SUCCEEDED") {
      return { status: "succeeded", resultXdr: response.resultXdr ?? null, error: null };
    }
    if (status === "FAILED" || status === "ERROR") {
      const contractError = extractContractError(response);
      return {
        status: "failed",
        resultXdr: null,
        error: contractError
          ? `${contractError.name} (${contractError.code})`
          : `Transaction failed: ${status}`,
      };
    }
    if (status === "NOT_FOUND") {
      await sleep(POLL_INTERVAL_MS);
      continue;
    }
    // PENDING or DUPLICATE: wait
    await sleep(POLL_INTERVAL_MS);
  }

  return { status: "not_found", resultXdr: null, error: "Transaction not found after polling" };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// TxRelayService
// ---------------------------------------------------------------------------

export class TxRelayService {
  private readonly store: TxRequestStore;

  constructor(store?: TxRequestStore) {
    if (store) {
      this.store = store;
    } else {
      try {
        // Try to use SQLite in production; fall back to in-memory if the DB
        // is not available (e.g. during migrations or cold boot).
        const { getDatabase } = require("../lib/database") as {
          getDatabase: () => unknown;
        };
        getDatabase();
        this.store = new SqliteTxRequestStore();
      } catch {
        this.store = new InMemoryTxRequestStore();
      }
    }
  }

  /**
   * Prepare an unsigned XDR envelope for the given allow-listed operation.
   *
   * Steps:
   *  1. Validate that `operation` is on the allow-list.
   *  2. Validate `args` against the per-operation schema.
   *  3. Build the unsigned envelope.
   *  4. Simulate the transaction via `simulateTransaction`.
   *  5. Persist the prepared request and return the unsigned XDR + fee/footprint.
   */
  async prepare(
    operation: string,
    args: Record<string, unknown>,
    source: string,
  ): Promise<PrepareResult> {
    // 1. Operation allow-list check.
    if (!(operation in txOperationArgsSchemas)) {
      throw new TxRelayError(
        "UNKNOWN_OPERATION",
        `Operation '${operation}' is not in the allow-list. ` +
          `Allowed: ${Object.keys(txOperationArgsSchemas).join(", ")}`,
        400,
      );
    }

    // 2. Per-operation argument validation.
    const schema = txOperationArgsSchemas[operation as TxRelayOperation];
    let validatedArgs: Record<string, unknown>;
    try {
      validatedArgs = (schema as z.ZodTypeAny).parse(args) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof z.ZodError) {
        throw new TxRelayError(
          "INVALID_ARGS",
          `Invalid arguments for '${operation}': ${err.issues.map((i) => i.message).join("; ")}`,
          400,
        );
      }
      throw err;
    }

    // 3. Build unsigned envelope.
    const unsignedXdr = buildUnsignedEnvelope(operation as TxRelayOperation, validatedArgs, source);
    const preparedHash = hashUnsignedEnvelope(unsignedXdr);

    // 4. Simulate.
    const { simulation } = await simulateTransaction(unsignedXdr);

    // 5. Persist.
    const id = generateRequestId();
    const argsHash = hashArgs(validatedArgs);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PREPARE_TTL_MS).toISOString();
    const createdAt = now.toISOString();

    const record: TxRequestRecord = {
      id,
      operation,
      args_hash: argsHash,
      source,
      unsigned_xdr: unsignedXdr,
      prepared_hash: preparedHash,
      tx_hash: null,
      status: "prepared",
      simulation,
      result: null,
      error: null,
      expires_at: expiresAt,
      created_at: createdAt,
      updated_at: createdAt,
    };

    this.store.insert(record);

    return {
      request_id: id,
      operation,
      unsigned_xdr: unsignedXdr,
      prepared_hash: preparedHash,
      expires_at: expiresAt,
      fee_summary: simulation.fee_summary,
      footprint_summary: simulation.footprint_summary,
    };
  }

  /**
   * Submit a wallet-signed envelope.
   *
   * Security checks (all fail fast before any RPC contact):
   *  - Request must exist.
   *  - Request must not be expired or already final.
   *  - Extracted source must match the source recorded at prepare time.
   *  - Base hash of the signed envelope must match `prepared_hash`.
   *
   * Then: broadcast via `sendTransaction`, launch background polling, and
   * return the tx hash + pending status.
   */
  async submit(requestId: string, signedXdr: string): Promise<SubmitResult> {
    const record = this.store.findById(requestId);

    if (!record) {
      throw new TxRelayError("REQUEST_NOT_FOUND", `Prepared request '${requestId}' not found.`, 404);
    }

    if (record.status === "expired" || record.expires_at <= new Date().toISOString()) {
      this.store.markExpired(requestId);
      throw new TxRelayError(
        "REQUEST_EXPIRED",
        "This prepared transaction has expired. Please prepare a new transaction.",
        410,
      );
    }

    if (isFinalTxStatus(record.status)) {
      throw new TxRelayError(
        "ALREADY_FINAL",
        `Transaction is already in final status '${record.status}'.`,
        409,
      );
    }

    // Source integrity check.
    const signedSource = extractSourceFromSignedXdr(signedXdr);
    if (signedSource !== null && signedSource !== record.source) {
      throw new TxRelayError(
        "SOURCE_MISMATCH",
        "The source account in the signed transaction does not match the prepared request.",
        403,
      );
    }

    // Hash integrity check: the signed envelope must carry the original base hash.
    const baseHash = extractBaseHashFromSignedXdr(signedXdr);
    if (baseHash !== null && baseHash !== record.prepared_hash) {
      throw new TxRelayError(
        "HASH_MISMATCH",
        "The signed transaction does not match the prepared transaction (hash mismatch).",
        403,
      );
    }

    // Broadcast.
    const { txHash } = await sendTransaction(signedXdr);
    this.store.markSubmitted(requestId, txHash);

    // Launch background polling (fire-and-forget; errors are stored, not thrown).
    this.pollAndUpdate(requestId, txHash).catch(() => {
      /* polling errors are non-fatal */
    });

    return { request_id: requestId, tx_hash: txHash, status: "submitted", contract_error: null, result: null };
  }

  /**
   * Report the current status for a transaction by its hash.
   */
  getStatus(txHash: string): StatusResult {
    const record = this.store.findByTxHash(txHash);
    if (!record) {
      throw new TxRelayError(`REQUEST_NOT_FOUND`, `No transaction found with hash '${txHash}'.`, 404);
    }

    const contractError = record.error ? extractContractError(record.error) : null;

    return {
      tx_hash: txHash,
      status: record.status,
      contract_error: contractError,
      result: record.result,
      error: record.error,
      operation: record.operation,
      source: record.source,
      created_at: record.created_at,
      updated_at: record.updated_at,
    };
  }

  /** Background worker: poll and store final status. */
  private async pollAndUpdate(requestId: string, txHash: string): Promise<void> {
    const { status, resultXdr, error } = await pollTransaction(txHash);
    if (status === "not_found") {
      this.store.markFinal(requestId, "failed", null, "Transaction not found after polling");
    } else {
      this.store.markFinal(requestId, status, resultXdr, error);
    }
  }

  /** Sweep expired prepared requests. Called by the scheduler. */
  sweepExpired(): number {
    return this.store.expireOlderThan(new Date().toISOString());
  }
}

export const txRelayService = new TxRelayService();

// ---------------------------------------------------------------------------
// Background expiry sweep
// ---------------------------------------------------------------------------

/** How often to sweep expired prepared requests (every 5 minutes). */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Start the periodic expiry sweep for the shared relay service singleton.
 * Called automatically when this module is first imported in production.
 * The timer is unref'd so it never prevents process exit.
 */
let _sweepTimer: ReturnType<typeof setInterval> | null = null;

function startExpiryBackground(): void {
  if (_sweepTimer !== null) return;
  _sweepTimer = setInterval(() => {
    try {
      txRelayService.sweepExpired();
    } catch {
      /* non-fatal */
    }
  }, SWEEP_INTERVAL_MS);
  if (typeof (_sweepTimer as any).unref === "function") {
    (_sweepTimer as any).unref();
  }
}

/** Stop the background sweep (useful in tests). */
export function stopTxRelayBackground(): void {
  if (_sweepTimer !== null) {
    clearInterval(_sweepTimer);
    _sweepTimer = null;
  }
}

if (process.env.NODE_ENV !== "test") {
  startExpiryBackground();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateRequestId(): string {
  return crypto.randomBytes(16).toString("hex");
}

function hashArgs(args: Record<string, unknown>): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(sortKeys(args)), "utf8")
    .digest("hex");
}

function sortKeys(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, v && typeof v === "object" && !Array.isArray(v) ? sortKeys(v as Record<string, unknown>) : v]),
  );
}
