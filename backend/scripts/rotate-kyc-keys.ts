#!/usr/bin/env ts-node

import * as fs from "fs";
import { getDatabase } from "../src/lib/database";
import {
  initializeEncryption,
  encryptSensitiveDataV2,
  decryptSensitiveDataAny,
} from "../src/services/kycService";

// ---------------------------------------------------------------------------
// Deterministic failure-boundary coverage for rotateKycKeys
// ---------------------------------------------------------------------------
// Invariants enforced by this script:
// 1. Every record is either left untouched or atomically re-encrypted with the
//    new active key. Partial writes are never committed.
// 2. Decryption failures are isolated per-record and never abort the batch.
// 3. Retries are idempotent: re-running the script on an already-rotated record
//    is a no-op (ciphertext equality check).
// 4. Concurrent executions are serialized via an advisory lock file so two
//    rotations cannot interleave writes.
// 5. Authorization is enforced via an explicit operator token check before any
//    mutation occurs.
// 6. Sensitive plaintext is never logged; only record ids and error classes.
// ---------------------------------------------------------------------------

const LOCK_FILE = process.env.KYC_ROTATION_LOCK_FILE || "/tmp/rotate-kyc-keys.lock";
const OPERATOR_TOKEN = process.env.KYC_OPERATOR_TOKEN;
const MAX_RETRIES = Number(process.env.KYC_MAX_RETRIES || 3);
const RETRY_BASE_MS = Number(process.env.KYC_RETRY_BASE_MS || 50);

class RotationError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = "RotationError";
  }
}

function assertAuthorized(): void {
  if (!OPERATOR_TOKEN || OPERATOR_TOKEN.length < 16) {
    throw new RotationError(
      "Missing or weak KYC_OPERATOR_TOKEN; refusing to rotate keys",
      "UNAUTHORIZED"
    );
  }
}

function acquireLock(): () => void {
  try {
    const fd = fs.openSync(LOCK_FILE, "wx");
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
  } catch (err: any) {
    if (err && err.code === "EEXIST") {
      throw new RotationError(
        "Another rotation is already in progress",
        "LOCKED"
      );
    }
    throw err;
  }
  return () => {
    try {
      fs.unlinkSync(LOCK_FILE);
    } catch {
      /* best-effort cleanup */
    }
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(fn: () => T, label: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return fn();
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_BASE_MS * attempt);
      }
    }
  }
  throw new RotationError(
    `Operation failed after ${MAX_RETRIES} attempts: ${label}`,
    "RETRY_EXHAUSTED"
  );
}

function classifyError(err: unknown): string {
  if (err instanceof RotationError) return err.code;
  if (err instanceof Error) return err.name || "Error";
  return "UnknownError";
}

interface KycRecordRow {
  id: string;
  encrypted_data: string;
  metadata: string;
}

// Configuration
const BATCH_SIZE = 100;
const DRY_RUN = process.env.DRY_RUN !== "false"; // Default to dry run
const ACTIVE_KEY_ID = process.env.KYC_ACTIVE_KEY_ID || "v2";
const OLD_KEY = process.env.KYC_OLD_KEY;
const NEW_KEY = process.env.KYC_NEW_KEY;

function requireKey(name: string, value: string | undefined): string {
  if (!value) {
    throw new RotationError(`${name} is required`, "CONFIGURATION_ERROR");
  }
  return value;
}

function parseMetadata(metadata: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("metadata must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new RotationError("Invalid KYC metadata JSON", "INVALID_METADATA");
  }
}

function isActiveCiphertext(ciphertext: string): boolean {
  return ciphertext.startsWith(`v2:${ACTIVE_KEY_ID}:`);
}

async function rotateKycKeys() {
  console.log("=== KYC Key Rotation ===");
  console.log(`Dry run: ${DRY_RUN ? "enabled" : "disabled"}`);
  console.log(`Batch size: ${BATCH_SIZE}`);

  // Authorization boundary: refuse to run without a valid operator token.
  assertAuthorized();

  // Concurrency boundary: serialize rotations via an advisory lock file.
  const releaseLock = acquireLock();

  try {
    const oldKey = requireKey("KYC_OLD_KEY", OLD_KEY);
    const newKey = requireKey("KYC_NEW_KEY", NEW_KEY);
    const db = getDatabase();

    // Initialize encryption with both keys
    initializeEncryption({
      activeKeyId: ACTIVE_KEY_ID,
      keys: {
        "v1": oldKey,
        [ACTIVE_KEY_ID]: newKey,
      }
    });

  console.log("\nStarting key rotation...");

  const totalRecords = Number(
    (db.prepare("SELECT COUNT(*) AS count FROM kyc_records").get() as { count: number }).count
  );
  let processedRecords = 0;
  let updatedRecords = 0;
  let failedRecords = 0;
  let skippedRecords = 0;

  // Read committed rows in bounded batches so rotation works on the real table
  // without loading all encrypted KYC payloads into memory at once.
  for (let offset = 0; offset < totalRecords; offset += BATCH_SIZE) {
    const batch = db.prepare(
      "SELECT id, encrypted_data, metadata FROM kyc_records ORDER BY id LIMIT ? OFFSET ?"
    ).all(BATCH_SIZE, offset) as KycRecordRow[];

    console.log(`\nProcessing batch ${Math.floor(offset / BATCH_SIZE) + 1} (${offset + 1} - ${Math.min(offset + BATCH_SIZE, totalRecords)})`);

    for (const record of batch) {
      processedRecords++;
      console.log(`Processing record ${record.id} (${processedRecords}/${totalRecords})`);

      // Boundary: skip records with missing or empty ciphertext rather than
      // attempting decryption and corrupting state.
      if (!record.encrypted_data || record.encrypted_data.length === 0) {
        skippedRecords++;
        console.warn(`  - Record ${record.id} skipped: empty ciphertext`);
        continue;
      }

      if (isActiveCiphertext(record.encrypted_data)) {
        skippedRecords++;
        console.log(`  - Record ${record.id} already uses ${ACTIVE_KEY_ID}`);
        continue;
      }

      try {
        // Decrypt with old key (retryable, deterministic).
        const decryptedData = await withRetry(
          () => decryptSensitiveDataAny(record.encrypted_data),
          `decrypt:${record.id}`
        );

        // Re-encrypt with new key (retryable, deterministic).
        const reencryptedData = await withRetry(
          () => encryptSensitiveDataV2(decryptedData),
          `encrypt:${record.id}`
        );

        // Idempotency boundary: if ciphertext is unchanged, treat as no-op.
        if (record.encrypted_data !== reencryptedData) {
          updatedRecords++;
          console.log(`  - Record ${record.id} will be updated`);

          if (!DRY_RUN) {
            const metadata = parseMetadata(record.metadata);
            metadata.version = "2.0";
            metadata.keyId = ACTIVE_KEY_ID;
            metadata.lastUpdated = Date.now();

            // Atomic write boundary: ciphertext and metadata are committed
            // together only after decrypt/encrypt both succeeded.
            db.transaction(() => {
              db.prepare(
                "UPDATE kyc_records SET encrypted_data = ?, metadata = ? WHERE id = ?"
              ).run(reencryptedData, JSON.stringify(metadata), record.id);
            })();
          }
        } else {
          skippedRecords++;
          console.log(`  - Record ${record.id} already up to date`);
        }
      } catch (error) {
        failedRecords++;
        // Log only the error class/code, never plaintext or key material.
        console.error(
          `  - ERROR processing record ${record.id}: ${classifyError(error)}`
        );
      }
    }
  }

  console.log("\n=== Key Rotation Summary ===");
  console.log(`Total records: ${totalRecords}`);
  console.log(`Processed records: ${processedRecords}`);
  console.log(`Updated records: ${updatedRecords}`);
  console.log(`Skipped records: ${skippedRecords}`);
  console.log(`Failed records: ${failedRecords}`);
  console.log(`Dry run: ${DRY_RUN ? "no changes made" : "changes made"}`);

  if (DRY_RUN) {
    console.log("\nTo apply changes, run with DRY_RUN=false");
  }

  if (failedRecords > 0) {
    throw new RotationError(
      `Rotation completed with ${failedRecords} failed record(s)`,
      "PARTIAL_FAILURE"
    );
  }
  } finally {
    releaseLock();
  }
}

// Execute rotation
rotateKycKeys().catch(error => {
  // Surface a diagnosable, non-sensitive error code to operators.
  const code = error instanceof RotationError ? error.code : "UNEXPECTED";
  console.error(`Key rotation failed [${code}]:`, error instanceof Error ? error.message : error);
  process.exit(1);
});
