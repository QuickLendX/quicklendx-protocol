# KYC – Know Your Customer

## Overview

Invoice creation is gated on KYC verification: `POST /invoices` calls `getKycStatus` and returns `KYC_NOT_VERIFIED` until the submitting business has an approved record. This document describes the endpoints, status machine, encryption model, and audit requirements introduced in [#3432](https://github.com/QuickLendX/quicklendx-protocol/issues/3432).

---

## Status machine

```
 (none)
    │  POST /kyc (first submission)
    ▼
 pending ──────────────────────────────► verified   (admin approves)
    │                                        │
    │  POST /kyc/admin/:id/review            │  terminal – re-verification
    ▼  { decision: "reject" }                │  requires a DB-level admin reset
 rejected                                    │
    │
    │  POST /kyc (resubmit)
    ▼
 pending  (new record ID, incremented submissionCount)
```

Illegal transitions (e.g. approving a `verified` record, submitting while `pending`) return `409 ILLEGAL_KYC_TRANSITION`.

---

## Endpoints

### User endpoints

All user endpoints require `Authorization: Bearer <userId>`.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/v1/kyc` | Submit or resubmit a KYC payload. |
| `GET`  | `/api/v1/kyc/status` | Read own KYC status (no encrypted data returned). |

#### POST /api/v1/kyc

Accepts a discriminated-union payload with `entity_type: "business"` or `entity_type: "investor"`. Full schemas are defined in `src/validators/kyc.ts` and in `openapi.yaml`.

**Responses**

| Code | Meaning |
|------|---------|
| 201  | Record created with `status: "pending"`. |
| 400  | Zod validation error. |
| 401  | Missing or empty bearer token. |
| 409  | Current status prohibits submission (`pending` already exists). |

#### GET /api/v1/kyc/status

Returns `{ id, status, submitted_at, verified_at, review_note }`.  
`review_note` is only populated on `rejected` records.  
Encrypted payload fields are **never** included.

---

### Admin endpoints

All admin endpoints require a bearer API key whose scopes map to at least `support` role (read) or `operations_admin` / `super_admin` (write).

| Method | Path | Required role | Description |
|--------|------|---------------|-------------|
| `GET`  | `/api/v1/kyc/admin/pending` | support | List submissions (filterable by `?status=`). |
| `GET`  | `/api/v1/kyc/admin/:id` | support | View decrypted record (audited). |
| `POST` | `/api/v1/kyc/admin/:id/review` | operations_admin | Approve or reject. |

#### GET /api/v1/kyc/admin/pending

Returns `{ data, total, limit, offset }`. Each item contains:

```json
{
  "id": "01ARZ...",
  "user_id_hash": "a3f2...",   ← one-way SHA-256 hash, never the raw user ID
  "status": "pending",
  "submitted_at": 1718000000000,
  "verified_at": null,
  "review_note": null,
  "submission_count": 1
}
```

#### GET /api/v1/kyc/admin/:id

Decrypts the record and returns `{ id, status, submitted_at, verified_at, review_note, submission_count, payload }`.

`payload` is the decrypted KYC object with every field in `SENSITIVE_FIELDS` replaced by `"[REDACTED]"` (see `kycService.ts`). Every call writes a `KYC_ADMIN_VIEW` entry to the persistent JSONL audit log.

#### POST /api/v1/kyc/admin/:id/review

```json
// approve
{ "decision": "approve" }

// reject – reason is required
{ "decision": "reject", "reason": "Identity document expired" }
```

| Code | Meaning |
|------|---------|
| 200  | Transition applied; updated record metadata returned. |
| 400  | Missing rejection reason or validation error. |
| 404  | Record not found. |
| 409  | Illegal transition. |

---

## Data model

The `kyc_records` table (migration `v009_kyc_records.ts`):

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | ULID generated at submission time. |
| `user_id` | TEXT | Bearer-token user ID of the submitter. |
| `status` | TEXT | `pending` / `verified` / `rejected`. |
| `encrypted_data` | TEXT | JSON-serialized `EncryptedRecord` from `KycService.encrypt()`. |
| `submitted_at` | INTEGER | Unix timestamp (ms). |
| `verified_at` | INTEGER / NULL | Set on approval; cleared on rejection. |
| `metadata` | TEXT | JSON: `{ reviewNote, reviewedBy, reviewedAt, submissionCount }`. |

---

## Encryption

Envelope encryption via `KycService` (`src/services/kycService.ts`):

1. A random 32-byte DEK is generated for each record.
2. The payload is encrypted with AES-256-GCM using the DEK.
3. The DEK is wrapped with the KEK supplied by the active `KeyProvider` (`LocalKeyProvider` or `KmsKeyProvider`).
4. The wrapped DEK, IV, auth tag, ciphertext and key ID are stored together as `EncryptedRecord` JSON.
5. The raw DEK is zeroed immediately after use.

**Key configuration**

```env
# Local provider (dev / CI)
KYC_KEK_HEX=<64 hex chars>  # 32-byte AES key

# KMS provider (production) – set via app bootstrap, not env
```

Key rotation is handled by `scripts/rotate-kyc-keys.ts`. Rotation re-wraps the DEK without touching the payload ciphertext.

---

## Audit log

Every KYC operation appends an entry to the persistent JSONL audit log (`src/services/auditService.ts`):

| Operation | Trigger |
|-----------|---------|
| `KYC_SUBMIT` | User submits or resubmits. Actor = `hashForLog(userId)`. |
| `KYC_ADMIN_VIEW` | Admin decrypts a record. Actor = `api_key:<keyId>`. |
| `KYC_ADMIN_APPROVE` | Admin approves a record. |
| `KYC_ADMIN_REJECT` | Admin rejects a record. |

**PII policy**: audit entries must contain only `kycId`, `entityType`, and `role`—never raw user IDs, names, emails, or any field listed in `PII_FIELDS`. Use `hashForLog(userId)` for correlation.

---

## Logging / redaction

All log paths must run values through `redactPii()` or `hashForLog()` before emission. The redaction policy in `src/lib/logging/redaction-policy.json` lists KYC PII fields (`tax_id`, `email`, `customer_name`, etc.) under the `"secret"` tier.

---

## Scopes

Two new API-key scopes are registered in `src/config/scopes.ts`:

| Scope | Category | Description |
|-------|----------|-------------|
| `read:kyc` | read | Read KYC status and admin list. |
| `write:kyc` | write | Submit KYC data and trigger admin review. |

These scopes feed into `roleFromScopes` and are satisfied by the existing `read:*`, `write:*`, and `admin:*` wildcards.

---

## Invoice KYC gate

`POST /invoices` calls `getKycStatus(business)` which reads from `kyc_records WHERE user_id = ?`. After an admin approves a record the status column becomes `verified` and the gate passes. Verifications older than 12 months are rejected with `KYC_NOT_VERIFIED`.

---

## Running the tests

```bash
# KYC endpoint integration tests (submit → approve → invoice gate)
npx jest --config jest.config.cjs "kyc-endpoints"

# Existing KYC service and gating unit tests
npx jest --config jest.config.cjs "kyc"
```
