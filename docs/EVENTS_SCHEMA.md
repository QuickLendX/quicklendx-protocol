# QuickLendX — Contract Events Schema

> **Audience:** Off-chain integrators (indexers, dashboards, webhook consumers)
> who need to subscribe to and decode events emitted by the QuickLendX Soroban
> contract.

---

## Overview

The QuickLendX contract emits structured events via the Soroban
`env.events().publish(topics, data)` API. Each event has:

| Field     | Type       | Description                                                  |
|-----------|------------|--------------------------------------------------------------|
| `topics`  | `Vec<Val>` | `[Symbol(topic_name), ...]` — used for filtering             |
| `data`    | `Val`      | The event payload, serialised as an XDR `ScVal` map/struct   |

Events are available on-chain via `getEvents` RPC and off-chain via
[Horizon](https://developers.stellar.org/api) transaction result meta.

---

## How to Subscribe (JavaScript/TypeScript)

```typescript
import { SorobanRpc } from "@stellar/stellar-sdk";

const server = new SorobanRpc.Server("https://soroban-testnet.stellar.org");

const events = await server.getEvents({
  startLedger: 1000000,
  filters: [
    {
      type: "contract",
      contractIds: ["<CONTRACT_ID>"],
      topics: [["invoice_uploaded"]],   // topic_0 filter
    },
  ],
});

for (const event of events.events) {
  console.log(event.topic, event.value);
}
```

> All topic strings below are the **first topic** (`topic_0`) of the event.
> They are pinned as compile-time constants in `src/events/topics.rs` and must
> not be changed without a schema version bump. The registry test
> `src/test_event_topic_registry.rs` fails if any `#[contractevent]` struct is
> missing a matching `TOPIC_*` constant or if two constants share a topic.

---

## Event Index

| Event Name                  | Topic (`topic_0`)              | Constant                              | Emitter             |
|-----------------------------|--------------------------------|---------------------------------------|---------------------|
| [InvoiceUploaded]           | `invoice_uploaded`             | `TOPIC_INVOICE_UPLOADED`              | `store_invoice`     |
| [InvoiceVerified]           | `invoice_verified`             | `TOPIC_INVOICE_VERIFIED`              | `verify_invoice`    |
| [InvoiceCancelled]          | `invoice_cancelled`            | `TOPIC_INVOICE_CANCELLED`             | `cancel_invoice`    |
| [InvoiceFrozen]             | `invoice_frozen`               | `TOPIC_INVOICE_FROZEN`                | `freeze_invoice`    |
| [InvoiceFunded]             | `invoice_funded`               | `TOPIC_INVOICE_FUNDED`                | `accept_bid_and_fund` |
| [InvoiceSettled]            | `invoice_settled`              | `TOPIC_INVOICE_SETTLED`               | `settle_invoice`    |
| [InvoiceSettledFinal]       | `invoice_settled_final`        | `TOPIC_INVOICE_SETTLED_FINAL`         | `settle_invoice`    |
| [InvoiceDefaulted]          | `invoice_defaulted`            | `TOPIC_INVOICE_DEFAULTED`             | `mark_invoice_defaulted` |
| [InvoiceExpired]            | `invoice_expired`              | `TOPIC_INVOICE_EXPIRED`               | `prune_terminal_invoices` |
| [PartialPayment]            | `partial_payment`              | `TOPIC_PARTIAL_PAYMENT`               | `record_partial_payment` |
| [PaymentRecorded]           | `payment_recorded`             | `TOPIC_PAYMENT_RECORDED`              | `record_payment`    |
| [RepaymentAllocated]        | `repayment_allocated`          | `TOPIC_REPAYMENT_ALLOCATED`           | payment settlement  |
| [InvoiceMetadataUpdated]    | `invoice_metadata_updated`     | `TOPIC_INVOICE_METADATA_UPDATED`      | `update_invoice_metadata` |
| [InvoiceMetadataCleared]    | `invoice_metadata_cleared`     | `TOPIC_INVOICE_METADATA_CLEARED`      | `clear_invoice_metadata` |
| [InvoiceCategoryUpdated]    | `invoice_category_updated`     | `TOPIC_INVOICE_CATEGORY_UPDATED`      | `update_invoice_category` |
| [InvoiceTagAdded]           | `invoice_tag_added`            | `TOPIC_INVOICE_TAG_ADDED`             | `add_invoice_tag`   |
| [InvoiceTagRemoved]         | `invoice_tag_removed`          | `TOPIC_INVOICE_TAG_REMOVED`           | `remove_invoice_tag` |
| [InvoiceStatusUpdated]      | `invoice_status_updated`       | `TOPIC_INVOICE_STATUS_UPDATED`        | `update_invoice_status` |
| [BidPlaced]                 | `bid_placed`                   | `TOPIC_BID_PLACED`                    | `place_bid`         |
| [BidAccepted]               | `bid_accepted`                 | `TOPIC_BID_ACCEPTED`                  | `accept_bid_and_fund` |
| [BidWithdrawn]              | `bid_withdrawn`                | `TOPIC_BID_WITHDRAWN`                 | `withdraw_bid`      |
| [BidCancelled]              | `bid_cancelled`                | `TOPIC_BID_CANCELLED`                 | `cancel_bid`        |
| [BidExpired]                | `bid_expired`                  | `TOPIC_BID_EXPIRED`                   | `cleanup_expired_bids` |
| [BidTtlUpdated]             | `bid_ttl_updated`              | `TOPIC_BID_TTL_UPDATED`               | `update_bid_ttl`    |
| [BidExpiryGraceUpdated]     | `bid_expiry_grace_updated`     | `TOPIC_BID_EXPIRY_GRACE_UPDATED`      | `update_bid_expiry_grace` |
| [EscrowCreated]             | `escrow_created`               | `TOPIC_ESCROW_CREATED`                | `accept_bid_and_fund` |
| [EscrowReleased]            | `escrow_released`              | `TOPIC_ESCROW_RELEASED`               | `release_escrow`    |
| [EscrowRefunded]            | `escrow_refunded`              | `TOPIC_ESCROW_REFUNDED`               | `refund_escrow`     |
| [InvestmentWithdrawn]       | `investment_withdrawn`         | `TOPIC_INVESTMENT_WITHDRAWN`          | `withdraw_investment` |
| [DisputeCreated]            | `dispute_created`              | `TOPIC_DISPUTE_CREATED`               | `open_dispute`      |
| [DisputeUnderReview]        | `dispute_under_review`         | `TOPIC_DISPUTE_UNDER_REVIEW`          | `escalate_dispute`  |
| [DisputeResolved]           | `dispute_resolved`             | `TOPIC_DISPUTE_RESOLVED`              | `resolve_dispute`   |
| [DisputeRejected]           | `dispute_rejected`             | `TOPIC_DISPUTE_REJECTED`              | `reject_dispute`    |
| [InsuranceAdded]            | `insurance_added`              | `TOPIC_INSURANCE_ADDED`               | `add_insurance`     |
| [InsurancePremiumCollected] | `insurance_premium_collected`  | `TOPIC_INSURANCE_PREMIUM_COLLECTED`   | `collect_premium`   |
| [InsuranceClaimed]          | `insurance_claimed`            | `TOPIC_INSURANCE_CLAIMED`             | `claim_insurance`   |
| [PlatformFeeUpdated]        | `platform_fee_updated`         | `TOPIC_PLATFORM_FEE_UPDATED`          | `update_platform_fee` |
| [FeeStructureUpdated]       | `fee_structure_updated`        | `TOPIC_FEE_STRUCTURE_UPDATED`         | `update_fee_structure` |
| [PlatformFeeRouted]         | `platform_fee_routed`          | `TOPIC_PLATFORM_FEE_ROUTED`           | `route_platform_fee` |
| [PlatformFeeConfigUpdated]  | `platform_fee_config_updated`  | `TOPIC_PLATFORM_FEE_CONFIG_UPDATED`   | `update_platform_fee` |
| [TreasuryConfigured]        | `treasury_configured`          | `TOPIC_TREASURY_CONFIGURED`           | `configure_treasury` |
| [TreasuryRotationInitiated] | `treasury_rotation_initiated`  | `TOPIC_TREASURY_ROTATION_INITIATED`   | `initiate_treasury_rotation` |
| [TreasuryRotationConfirmed] | `treasury_rotation_confirmed`  | `TOPIC_TREASURY_ROTATION_CONFIRMED`   | `confirm_treasury_rotation` |
| [TreasuryRotationCancelled] | `treasury_rotation_cancelled`  | `TOPIC_TREASURY_ROTATION_CANCELLED`   | `cancel_treasury_rotation` |
| [ProfitFeeBreakdown]        | `profit_fee_breakdown`         | `TOPIC_PROFIT_FEE_BREAKDOWN`          | `settle_invoice`    |
| [RevenueDistributed]        | `revenue_distributed`          | `TOPIC_REVENUE_DISTRIBUTED`           | `distribute_revenue` |
| [InvestorVerified]          | `investor_verified`            | `TOPIC_INVESTOR_VERIFIED`             | `verify_investor`   |
| [KycSubmitted]              | `kyc_submitted`                | `TOPIC_KYC_SUBMITTED`                 | `submit_kyc_application` |
| [KycVerified]               | `kyc_verified`                 | `TOPIC_KYC_VERIFIED`                  | `verify_kyc`        |
| [KycRejected]               | `kyc_rejected`                 | `TOPIC_KYC_REJECTED`                  | `reject_kyc`        |
| [KycRevoked]                | `kyc_revoked`                  | `TOPIC_KYC_REVOKED`                   | `revoke_kyc`        |
| [InvestorFrozen]            | `investor_frozen`              | `TOPIC_INVESTOR_FROZEN`               | `freeze_investor`   |
| [InvestorUnfrozen]          | `investor_unfrozen`            | `TOPIC_INVESTOR_UNFROZEN`             | `unfreeze_investor` |
| [AuditValidation]           | `audit_validation`             | `TOPIC_AUDIT_VALIDATION`              | audit validation    |
| [AuditQuery]                | `audit_query`                  | `TOPIC_AUDIT_QUERY`                   | audit query         |
| [TtlExtended]               | `ttl_extended`                 | `TOPIC_TTL_EXTENDED`                  | internal TTL keeper |
| [AdminInitialized]          | `admin_initialized`            | `TOPIC_ADMIN_INITIALIZED`             | `initialize_admin`  |
| [ProtocolInitialized]       | `protocol_initialized`         | `TOPIC_PROTOCOL_INITIALIZED`          | `initialize`        |
| [ScanItemFailed]            | `scan_item_failed`             | `TOPIC_SCAN_ITEM_FAILED`              | overdue scan        |
| [Paused]                    | `paused`                       | `TOPIC_PAUSED`                        | `pause`             |
| [Unpaused]                  | `unpaused`                     | `TOPIC_UNPAUSED`                      | `unpause`           |
| [EmergencyWithdrawalInitiated] | `emergency_withdrawal_initiated` | `TOPIC_EMERGENCY_WITHDRAWAL_INITIATED` | `initiate_emergency_withdrawal` |
| [EmergencyWithdrawalExecuted]  | `emergency_withdrawal_executed`  | `TOPIC_EMERGENCY_WITHDRAWAL_EXECUTED`  | `execute_emergency_withdrawal` |
| [EmergencyWithdrawalCancelled] | `emergency_withdrawal_cancelled` | `TOPIC_EMERGENCY_WITHDRAWAL_CANCELLED` | `cancel_emergency_withdrawal` |
| [AdminSet]                  | `admin_set`                    | `TOPIC_ADMIN_SET`                     | `set_admin`         |
| [IncidentModeEntered]       | `incident_mode_entered`        | `TOPIC_INCIDENT_MODE_ENTERED`         | `enter_incident_mode` |
| [IncidentModeExited]        | `incident_mode_exited`         | `TOPIC_INCIDENT_MODE_EXITED`          | `exit_incident_mode` |
| [UpgradeScheduled]          | `upg_sch`                      | `TOPIC_UPGRADE_SCHEDULED`             | `schedule_upgrade`  |
| [UpgradeCancelled]          | `upg_can`                      | `TOPIC_UPGRADE_CANCELLED`             | `cancel_upgrade`    |
| [UpgradeExecuted]           | `upg_exe`                      | `TOPIC_UPGRADE_EXECUTED`              | `execute_upgrade`   |
| [BackupCreated]             | `backup_created`               | `TOPIC_BACKUP_CREATED`                | `create_backup`     |
| [BackupRestored]            | `backup_restored`              | `TOPIC_BACKUP_RESTORED`               | `restore_backup`    |
| [BackupValidated]           | `backup_validated`             | `TOPIC_BACKUP_VALIDATED`              | `validate_backup`   |
| [BackupArchived]            | `backup_archived`              | `TOPIC_BACKUP_ARCHIVED`               | `archive_backup`    |
| [BackupsCleaned]            | `backups_cleaned`              | `TOPIC_BACKUPS_CLEANED`               | `clean_old_backups` |
| [RetentionPolicyUpdated]    | `retention_policy_updated`     | `TOPIC_RETENTION_POLICY_UPDATED`      | `update_retention_policy` |
| [SchemaVersionSet]          | `schema_version_set`           | `TOPIC_SCHEMA_VERSION_SET`            | `set_schema_version` |
| [MigrationStarted]          | `migration_started`            | `TOPIC_MIGRATION_STARTED`             | `start_migration`   |
| [MigrationCompleted]        | `migration_completed`          | `TOPIC_MIGRATION_COMPLETED`           | `complete_migration` |
| [MigrationRolledBack]       | `migration_rolled_back`        | `TOPIC_MIGRATION_ROLLED_BACK`         | `rollback_migration` |
| [MigrationFailed]           | `migration_failed`             | `TOPIC_MIGRATION_FAILED`              | `migrate_page`      |

---

## Field Type Reference

| Schema Type   | Soroban / XDR type    | Notes                                   |
|---------------|-----------------------|-----------------------------------------|
| `bytes32`     | `BytesN<32>`          | Hex-encoded 32-byte identifier          |
| `address`     | `Address`             | Stellar account or contract address (G…/C…) |
| `i128`        | `i128`                | Signed 128-bit integer, smallest unit   |
| `u32`         | `u32`                 | Unsigned 32-bit integer                 |
| `u64`         | `u64`                 | Unix timestamp (seconds since epoch) or duration |
| `string`      | `soroban_sdk::String` | UTF-8, length-bounded by protocol limits |
| `bool`        | `bool`                | `true` / `false`                        |

---

## Invoice Events

### `InvoiceUploaded`

Emitted when a business uploads a new invoice.

**Topic:** `invoice_uploaded`  
**Semantic alias:** `InvoiceCreated`

```json
{
  "invoice_id":  "<bytes32>",
  "business":    "<address>",
  "amount":      "<i128>",
  "currency":    "<address>",
  "due_date":    "<u64>",
  "timestamp":   "<u64>"
}
```

**Example:**
```json
{
  "invoice_id":  "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  "business":    "GBUSINESS1EXAMPLEADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXV5Z",
  "amount":      50000000000,
  "currency":    "CDLZFC3SYJYDZT7K67VZ75HPJVOKJ4OQTF7S54XYDNKXL7SVN39DQNI",
  "due_date":    1751328000,
  "timestamp":   1748649600
}
```

---

### `InvoiceVerified`

Emitted when an admin approves an invoice for bidding.

**Topic:** `invoice_verified`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "timestamp":  "<u64>"
}
```

---

### `InvoiceCancelled`

Emitted when a business cancels an invoice (before funding).

**Topic:** `invoice_cancelled`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "timestamp":  "<u64>"
}
```

---

### `InvoiceFunded`

Emitted when an investor's bid is accepted and the invoice transitions to
`Funded` status.

**Topic:** `invoice_funded`

```json
{
  "invoice_id": "<bytes32>",
  "investor":   "<address>",
  "amount":     "<i128>",
  "timestamp":  "<u64>"
}
```

---

### `InvoiceSettled`

Emitted when an invoice is fully settled and proceeds are distributed.

**Topic:** `invoice_settled`  
**Semantic alias:** `LoanSettled`

```json
{
  "invoice_id":       "<bytes32>",
  "business":         "<address>",
  "investor":         "<address>",
  "investor_return":  "<i128>",
  "platform_fee":     "<i128>",
  "timestamp":        "<u64>"
}
```

> `investor_return + platform_fee` equals the total collected from the business.

---

### `InvoiceSettledFinal`

Emitted after all disbursements complete — final acknowledgement of settlement.

**Topic:** `invoice_settled_final`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "investor":   "<address>",
  "total_paid": "<i128>",
  "timestamp":  "<u64>"
}
```

---

### `InvoiceDefaulted`

Emitted when an invoice is marked as defaulted (business failed to repay).

**Topic:** `invoice_defaulted`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "investor":   "<address>",
  "timestamp":  "<u64>"
}
```

---

### `InvoiceExpired`

Emitted when an invoice passes its `due_date` without settlement or default.

**Topic:** `invoice_expired`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "due_date":   "<u64>"
}
```

---

### `InvoiceFrozen`

Emitted when an admin applies a freeze to an invoice via `freeze_invoice`.
The `freeze_appeal_channel` field is a static pointer to the off-chain appeals
process that the affected business can use to contest the freeze.

**Topic:** `invoice_frozen`  
**Emitter:** `freeze_invoice(admin, invoice_id, reason)`  
**Issue:** #1959

```json
{
  "invoice_id":           "<bytes32>",
  "frozen_by":            "<address>",
  "reason":               "<string>",
  "freeze_appeal_channel": "<string>",
  "timestamp":            "<u64>"
}
```

**`reason` values** (stable machine-readable labels, never enum variant names):

| `BusinessFreezeReason` variant | `reason` string         |
|--------------------------------|-------------------------|
| `AdminAction`                  | `"admin_action"`        |
| `KYCRejected`                  | `"kyc_rejected"`        |
| `ComplianceViolation`          | `"compliance_violation"` |
| `SuspiciousActivity`           | `"suspicious_activity"` |
| `LegalHold`                    | `"legal_hold"`          |
| `FraudSuspected`               | `"fraud_suspected"`     |
| `Dispute`                      | `"dispute"`             |
| `Voluntary`                    | `"voluntary"`           |

**`freeze_appeal_channel`** is always `"docs/APPEALS.md"`.  Downstream consumers
(dashboards, notification services, support tooling) should surface this value
directly to the affected business so they know where to file an appeal without
having to page an engineer.

**Example:**
```json
{
  "invoice_id":            "a1b2c3d4...",
  "frozen_by":             "GC5DNYW4...",
  "reason":                "compliance_violation",
  "freeze_appeal_channel": "docs/APPEALS.md",
  "timestamp":             1720000000
}
```

**Backwards compatibility note:** The `freeze_appeal_channel` field was added in
issue #1959.  Indexers that do not recognise this field can safely ignore it —
the topic and all existing fields are unchanged.

> See [`docs/APPEALS.md`](APPEALS.md) for the full appeals process documentation.

---

### `PartialPayment`

Emitted on each instalment received towards an invoice.

**Topic:** `partial_payment`

```json
{
  "invoice_id":      "<bytes32>",
  "business":        "<address>",
  "payment_amount":  "<i128>",
  "total_paid":      "<i128>",
  "progress":        "<u32>",
  "transaction_id":  "<string>"
}
```

> `progress` is an integer percentage `0–100` indicating how much of the
> invoice face value has been paid.

---

### `PaymentRecorded`

Emitted when a payment record is durably stored on-chain.

**Topic:** `payment_recorded`

```json
{
  "invoice_id":     "<bytes32>",
  "payer":          "<address>",
  "amount":         "<i128>",
  "transaction_id": "<string>",
  "timestamp":      "<u64>"
}
```

---

## Bid Events

### `BidPlaced`

Emitted when an investor places a bid on a verified invoice.

**Topic:** `bid_placed`

```json
{
  "bid_id":                "<bytes32>",
  "invoice_id":            "<bytes32>",
  "investor":              "<address>",
  "bid_amount":            "<i128>",
  "expected_return":       "<i128>",
  "timestamp":             "<u64>",
  "expiration_timestamp":  "<u64>"
}
```

> `expected_return > bid_amount` always. The delta is the investor's fee.
> Bids expire after the TTL set by `update_bid_ttl`.

---

### `BidAccepted`

Emitted when the business accepts a bid (triggers escrow creation).

**Topic:** `bid_accepted`

```json
{
  "bid_id":          "<bytes32>",
  "invoice_id":      "<bytes32>",
  "investor":        "<address>",
  "business":        "<address>",
  "bid_amount":      "<i128>",
  "expected_return": "<i128>",
  "timestamp":       "<u64>"
}
```

---

### `BidWithdrawn`

Emitted when an investor cancels their unaccepted bid.

**Topic:** `bid_withdrawn`

```json
{
  "bid_id":      "<bytes32>",
  "invoice_id":  "<bytes32>",
  "investor":    "<address>",
  "bid_amount":  "<i128>",
  "timestamp":   "<u64>"
}
```

---

### `BidExpired`

Emitted when a bid's TTL elapses and it is cleaned up.

**Topic:** `bid_expired`

```json
{
  "bid_id":                "<bytes32>",
  "invoice_id":            "<bytes32>",
  "investor":              "<address>",
  "bid_amount":            "<i128>",
  "expiration_timestamp":  "<u64>"
}
```

---

## Escrow & Investment Events

### `EscrowCreated`

Emitted when investor funds are locked in escrow (atomically with `BidAccepted`).

**Topic:** `escrow_created`  
**Semantic alias:** `FundsLocked`

```json
{
  "escrow_id":  "<bytes32>",
  "invoice_id": "<bytes32>",
  "investor":   "<address>",
  "business":   "<address>",
  "amount":     "<i128>"
}
```

> No PII is included. Funds are locked atomically; no partial state is possible.

---

### `EscrowReleased`

Emitted when escrowed funds are released to the business after settlement.

**Topic:** `escrow_released`

```json
{
  "escrow_id":  "<bytes32>",
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "amount":     "<i128>"
}
```

---

### `EscrowRefunded`

Emitted when escrowed funds are returned to the investor (e.g. after
`withdraw_investment` or invoice cancellation).

**Topic:** `escrow_refunded`

```json
{
  "escrow_id":  "<bytes32>",
  "invoice_id": "<bytes32>",
  "investor":   "<address>",
  "amount":     "<i128>"
}
```

---

### `InvestmentWithdrawn`

Emitted when an investor withdraws their active investment before settlement.

**Topic:** `investment_withdrawn`

```json
{
  "investment_id": "<bytes32>",
  "invoice_id":    "<bytes32>",
  "investor":      "<address>",
  "amount":        "<i128>"
}
```

---

## KYC & Verification Events

### `InvestorVerified`

Emitted when an admin verifies an investor's KYC submission and sets their
investment limit.

**Topic:** `investor_verified`

```json
{
  "investor":         "<address>",
  "investment_limit": "<i128>",
  "verified_at":      "<u64>"
}
```

---

## Dispute Events

### `DisputeCreated`

Emitted when a business or investor opens a dispute on a funded invoice.

**Topic:** `dispute_created`  
**Semantic alias:** `DisputeOpened`

```json
{
  "invoice_id":  "<bytes32>",
  "created_by":  "<address>",
  "reason":      "<string>",
  "timestamp":   "<u64>"
}
```

> **Privacy:** `reason` must not contain PII. It is a reason code or a brief
> description. Max length enforced by `MAX_DISPUTE_REASON_LENGTH`.

---

### `DisputeUnderReview`

Emitted when an admin moves a dispute into the review state.

**Topic:** `dispute_under_review`

```json
{
  "invoice_id":  "<bytes32>",
  "reviewed_by": "<address>",
  "timestamp":   "<u64>"
}
```

---

### `DisputeResolved`

Emitted when an admin closes a dispute with a resolution.

**Topic:** `dispute_resolved`

```json
{
  "invoice_id":  "<bytes32>",
  "resolved_by": "<address>",
  "resolution":  "<string>",
  "timestamp":   "<u64>"
}
```

---

## Fee Events

### `PlatformFeeUpdated`

Emitted when the global platform fee (in basis points) is changed.

**Topic:** `platform_fee_updated`

```json
{
  "fee_bps":    "<u32>",
  "updated_at": "<u64>",
  "updated_by": "<address>"
}
```

> 1 bps = 0.01%. Maximum value enforced by `MAX_PLATFORM_FEE_BPS`.

---

### `FeeStructureUpdated`

Emitted when a named fee type (e.g. `ProtocolFee`, `LiquidityFee`) is updated.

**Topic:** `fee_structure_updated`

```json
{
  "fee_type":    "<string>",
  "old_fee_bps": "<u32>",
  "new_fee_bps": "<u32>",
  "updated_by":  "<address>",
  "timestamp":   "<u64>"
}
```

---

### `PlatformFeeRouted`

Emitted when collected platform fees are forwarded to the treasury.

**Topic:** `platform_fee_routed`

```json
{
  "invoice_id":  "<bytes32>",
  "recipient":   "<address>",
  "fee_amount":  "<i128>",
  "timestamp":   "<u64>"
}
```

---

### `ProfitFeeBreakdown`

Emitted alongside `InvoiceSettled` to provide a detailed fee breakdown for
auditing.

**Topic:** `profit_fee_breakdown`

```json
{
  "invoice_id":        "<bytes32>",
  "investment_amount": "<i128>",
  "payment_amount":    "<i128>",
  "gross_profit":      "<i128>",
  "platform_fee":      "<i128>",
  "investor_return":   "<i128>",
  "fee_bps_applied":   "<i128>",
  "timestamp":         "<u64>"
}
```

> `investor_return + platform_fee == payment_amount` (conservation invariant).

---

## Insurance Events

### `InsuranceAdded`

Emitted when an investor adds insurance coverage to their investment.

**Topic:** `insurance_added`

```json
{
  "investment_id":       "<bytes32>",
  "invoice_id":          "<bytes32>",
  "investor":            "<address>",
  "provider":            "<address>",
  "coverage_percentage": "<u32>",
  "coverage_amount":     "<i128>",
  "premium_amount":      "<i128>"
}
```

---

### `InsurancePremiumCollected`

Emitted when the insurance premium is transferred to the provider.

**Topic:** `insurance_premium_collected`

```json
{
  "investment_id":  "<bytes32>",
  "provider":       "<address>",
  "premium_amount": "<i128>"
}
```

---

### `InsuranceClaimed`

Emitted when an investor successfully claims insurance after a default.

**Topic:** `insurance_claimed`

```json
{
  "investment_id":   "<bytes32>",
  "invoice_id":      "<bytes32>",
  "provider":        "<address>",
  "coverage_amount": "<i128>"
}
```

---

## Invoice Metadata Events

### `InvoiceMetadataUpdated`

Emitted when structured line-item metadata is attached to an invoice.

**Topic:** `invoice_metadata_updated`

> **Privacy:** `customer_name` and `tax_id` are **not** emitted. Only aggregate
> statistics are included to prevent PII leakage.

```json
{
  "invoice_id":      "<bytes32>",
  "line_item_count": "<u32>",
  "total_value":     "<i128>",
  "timestamp":       "<u64>"
}
```

---

### `InvoiceMetadataCleared`

Emitted when metadata is removed from an invoice.

**Topic:** `invoice_metadata_cleared`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>"
}
```

---

### `InvoiceCategoryUpdated`

Emitted when the business changes an invoice's category.

**Topic:** `invoice_category_updated`

```json
{
  "invoice_id":   "<bytes32>",
  "business":     "<address>",
  "old_category": "<string>",
  "new_category": "<string>"
}
```

---

### `InvoiceTagAdded` / `InvoiceTagRemoved`

Emitted when searchable tags are added or removed.

**Topics:** `invoice_tag_added` / `invoice_tag_removed`

```json
{
  "invoice_id": "<bytes32>",
  "business":   "<address>",
  "tag":        "<string>"
}
```

---

## Protocol Lifecycle Events

### `ProtocolInitialized`

Emitted once when the contract is first initialised.

**Topic:** `protocol_initialized`

```json
{
  "admin":                "<address>",
  "treasury":             "<address>",
  "fee_bps":              "<u32>",
  "min_invoice_amount":   "<i128>",
  "max_due_date_days":    "<u64>",
  "grace_period_seconds": "<u64>",
  "timestamp":            "<u64>"
}
```

---

### `AdminInitialized`

Emitted when the admin key is set or transferred.

**Topic:** `admin_initialized`

```json
{
  "admin": "<address>"
}
```

---

## Backup & Retention Events

### `BackupCreated`

```json
{ "backup_id": "<bytes32>", "invoice_count": "<u32>", "timestamp": "<u64>" }
```

### `BackupRestored`

```json
{ "backup_id": "<bytes32>", "invoice_count": "<u32>", "timestamp": "<u64>" }
```

### `BackupValidated`

```json
{ "backup_id": "<bytes32>", "success": "<bool>", "timestamp": "<u64>" }
```

### `BackupArchived`

```json
{ "backup_id": "<bytes32>", "timestamp": "<u64>" }
```

### `BackupsCleaned`

```json
{ "removed_count": "<u32>", "timestamp": "<u64>" }
```

### `RetentionPolicyUpdated`

```json
{
  "max_backups":           "<u32>",
  "max_age_seconds":       "<u64>",
  "auto_cleanup_enabled":  "<bool>",
  "timestamp":             "<u64>"
}
```

---

## Miscellaneous Events

### `RevenueDistributed`

Emitted when accumulated revenue is split between treasury, developer, and
platform pools.

**Topic:** `revenue_distributed`

```json
{
  "period":            "<u64>",
  "treasury_amount":   "<i128>",
  "developer_amount":  "<i128>",
  "platform_amount":   "<i128>"
}
```

---

### `TtlExtended`

Emitted by the internal TTL keeper when storage entries are bumped.

**Topic:** `ttl_extended`

```json
{
  "kind":  "<string>",
  "count": "<u32>"
}
```

---

### `BidTtlUpdated`

Emitted when an admin changes the bid time-to-live window.

**Topic:** `bid_ttl_updated`

```json
{
  "old_days":  "<u64>",
  "new_days":  "<u64>",
  "admin":     "<address>",
  "timestamp": "<u64>"
}
```

---

## Semantic Aliases

The following type aliases exist in `src/events.rs` for domain clarity.
Indexers should subscribe using the **canonical topic** listed in the table.

| Alias           | Canonical Type      | Canonical Topic      |
|-----------------|---------------------|----------------------|
| `InvoiceCreated`| `InvoiceUploaded`   | `invoice_uploaded`   |
| `FundsLocked`   | `EscrowCreated`     | `escrow_created`     |
| `LoanSettled`   | `InvoiceSettled`    | `invoice_settled`    |
| `DisputeOpened` | `DisputeCreated`    | `dispute_created`    |

---

## Privacy & Security Notes

- **No PII is emitted.** Customer names, tax IDs, and KYC data are never
  included in any event payload.
- `InvoiceMetadataUpdated` emits only aggregate counts and totals, not raw
  line items.
- `DisputeCreated.reason` is a short reason code. Engineers must not write PII
  into this field when calling `open_dispute`.
- All `address` values are Stellar public keys (G…) or contract IDs (C…).
  They are pseudonymous, not personally identifiable.

---

## Source Reference

All event struct definitions live in
[`quicklendx-contracts/src/events/`](../quicklendx-contracts/src/events/).
Topic constants are prefixed `TOPIC_` and live in
[`quicklendx-contracts/src/events/topics.rs`](../quicklendx-contracts/src/events/topics.rs);
they are the authoritative source of truth for topic strings. Any change to a
topic constant is a **breaking schema change** and requires a version bump.

---

*See also: [`docs/events.md`](events.md) — event ingestion API for the backend
webhook endpoint.*
