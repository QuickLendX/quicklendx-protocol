// ============================================================================
// Topic Constants
//
// These compile-time constants pin the exact Symbol used as the first topic
// for every event. Off-chain indexers import these to avoid hard-coding
// string literals. Any rename here is a breaking schema change.
// ============================================================================

/// Topic for `InvoiceUploaded` / `InvoiceCreated` events.
/// The `#[contractevent]` macro uses the snake_case struct name as the topic.
pub const TOPIC_INVOICE_UPLOADED: &str = "invoice_uploaded";
/// Topic for `InvoiceVerified` events.
pub const TOPIC_INVOICE_VERIFIED: &str = "invoice_verified";
/// Topic for `InvoiceCancelled` events.
pub const TOPIC_INVOICE_CANCELLED: &str = "invoice_cancelled";
/// Topic for `InvoiceSettled` / `LoanSettled` events.
pub const TOPIC_INVOICE_SETTLED: &str = "invoice_settled";
/// Topic for `InvoiceDefaulted` events.
pub const TOPIC_INVOICE_DEFAULTED: &str = "invoice_defaulted";
/// Topic for `InvoiceExpired` events.
pub const TOPIC_INVOICE_EXPIRED: &str = "invoice_expired";
/// Topic for `PartialPayment` events.
pub const TOPIC_PARTIAL_PAYMENT: &str = "partial_payment";
/// Topic for `PaymentRecorded` events.
pub const TOPIC_PAYMENT_RECORDED: &str = "payment_recorded";
/// Topic for versioned `RepaymentAllocated` events (additive; does not replace `pay_rec`).
pub const TOPIC_REPAYMENT_ALLOCATED: &str = "repayment_allocated";
/// Topic for `InvoiceSettledFinal` events.
pub const TOPIC_INVOICE_SETTLED_FINAL: &str = "invoice_settled_final";
/// Topic for `InvoiceFunded` events.
pub const TOPIC_INVOICE_FUNDED: &str = "invoice_funded";
/// Topic for `BidPlaced` events.
pub const TOPIC_BID_PLACED: &str = "bid_placed";
/// Topic for `BidAccepted` events.
pub const TOPIC_BID_ACCEPTED: &str = "bid_accepted";
/// Topic for `BidWithdrawn` events.
pub const TOPIC_BID_WITHDRAWN: &str = "bid_withdrawn";
/// Topic for `BidCancelled` events.
pub const TOPIC_BID_CANCELLED: &str = "bid_cancelled";
/// Topic for `BidExpired` events.
pub const TOPIC_BID_EXPIRED: &str = "bid_expired";
/// Topic for `EscrowCreated` / `FundsLocked` events.
pub const TOPIC_ESCROW_CREATED: &str = "escrow_created";
/// Topic for `EscrowReleased` events.
pub const TOPIC_ESCROW_RELEASED: &str = "escrow_released";
/// Topic for `EscrowRefunded` events.
pub const TOPIC_ESCROW_REFUNDED: &str = "escrow_refunded";
/// Topic for `InvestmentWithdrawn` events.
pub const TOPIC_INVESTMENT_WITHDRAWN: &str = "investment_withdrawn";
pub const TOPIC_POSITION_OFFERED: &str = "position_offered";
pub const TOPIC_POSITION_TRANSFERRED: &str = "position_transferred";
pub const TOPIC_POSITION_OFFER_CANCELLED: &str = "position_offer_cancelled";
/// Topic for `DisputeCreated` / `DisputeOpened` events.
pub const TOPIC_DISPUTE_CREATED: &str = "dispute_created";
/// Topic for `DisputeUnderReview` events.
pub const TOPIC_DISPUTE_UNDER_REVIEW: &str = "dispute_under_review";
/// Topic for `DisputeResolved` events.
pub const TOPIC_DISPUTE_RESOLVED: &str = "dispute_resolved";
/// Topic for `DisputeRejected` events.
pub const TOPIC_DISPUTE_REJECTED: &str = "dispute_rejected";
/// Topic for `TreasuryRotationInitiated` events.
pub const TOPIC_TREASURY_ROTATION_INITIATED: &str = "treasury_rotation_initiated";
/// Topic for `TreasuryRotationConfirmed` events.
pub const TOPIC_TREASURY_ROTATION_CONFIRMED: &str = "treasury_rotation_confirmed";
/// Topic for `TreasuryRotationCancelled` events.
pub const TOPIC_TREASURY_ROTATION_CANCELLED: &str = "treasury_rotation_cancelled";
/// Topic for `InvoiceFrozen` events.
///
/// Emitted when an admin applies a freeze to an invoice via `freeze_invoice`.
/// The payload includes a `freeze_appeal_channel` field that points consumers
/// to the appeals process documented in `docs/APPEALS.md`.
pub const TOPIC_INVOICE_FROZEN: &str = "invoice_frozen";

// ============================================================================
// Storage-schema version and migration topic constants
//
// These pin the exact event topics used by the migration lifecycle machinery.
// Off-chain reconciliation tools must subscribe to these topics to track
// schema upgrades and ensure no committed protocol action is lost.
// Any rename here is a BREAKING schema change.
// ============================================================================

/// Topic emitted when a storage schema migration is started.
///
/// Subscribers can use `schema_from` and `schema_to` to determine which
/// migration is in progress and whether a rollback is needed.
pub const TOPIC_MIGRATION_STARTED: &str = "migration_started";

/// Topic emitted when a storage schema migration completes successfully.
///
/// The `records_migrated` field allows off-chain tools to verify record counts
/// against their own state.
pub const TOPIC_MIGRATION_COMPLETED: &str = "migration_completed";

/// Topic emitted when a storage schema migration is rolled back.
///
/// A rollback leaves storage at `schema_from` with no partial state.
pub const TOPIC_MIGRATION_ROLLED_BACK: &str = "migration_rolled_back";

/// Topic emitted when a storage schema migration fails partway through.
///
/// The `records_migrated` field indicates how many records were processed
/// before the failure.  The migration is resumable from `next_offset`.
pub const TOPIC_MIGRATION_FAILED: &str = "migration_failed";

/// Topic emitted when a bounded migration runner step completes.
pub const TOPIC_MIGRATION_STEP: &str = "migration_step";

/// Topic emitted when the storage schema version is recorded or updated.
pub const TOPIC_SCHEMA_VERSION_SET: &str = "schema_version_set";

/// Topic constants for upgrade lifecycle events.
pub const TOPIC_UPGRADE_SCHEDULED: &str = "upg_sch";
pub const TOPIC_UPGRADE_CANCELLED: &str = "upg_can";
pub const TOPIC_UPGRADE_EXECUTED: &str = "upg_exe";

/// Topic for `RecoveryRecorded` events on defaulted invoices.
pub const TOPIC_RECOVERY_RECORDED: &str = "recovery_recorded";
/// Topic for `RecoveryClosed` events on defaulted invoices.
pub const TOPIC_RECOVERY_CLOSED: &str = "recovery_closed";

pub const TOPIC_POSITION_OFFERED: &str = "position_offered";
pub const TOPIC_POSITION_TRANSFERRED: &str = "position_transferred";
pub const TOPIC_POSITION_OFFER_CANCELLED: &str = "position_offer_cancelled";
/// Topic for `DebtorNominated` events.
pub const TOPIC_DEBTOR_NOMINATED: &str = "debtor_nominated";
/// Topic for `InvoiceAcknowledged` events.
pub const TOPIC_INVOICE_ACKNOWLEDGED: &str = "invoice_acknowledged";
/// Topic for `DebtorPayment` events.
pub const TOPIC_DEBTOR_PAYMENT: &str = "debtor_payment";
// ============================================================================
// Invoice metadata / classification topic constants
// ============================================================================

/// Topic for `InvoiceMetadataUpdated` events.
pub const TOPIC_INVOICE_METADATA_UPDATED: &str = "invoice_metadata_updated";
/// Topic for `InvoiceMetadataCleared` events.
pub const TOPIC_INVOICE_METADATA_CLEARED: &str = "invoice_metadata_cleared";
/// Topic for `InvoiceCategoryUpdated` events.
pub const TOPIC_INVOICE_CATEGORY_UPDATED: &str = "invoice_category_updated";
/// Topic for `InvoiceTagAdded` events.
pub const TOPIC_INVOICE_TAG_ADDED: &str = "invoice_tag_added";
/// Topic for `InvoiceTagRemoved` events.
pub const TOPIC_INVOICE_TAG_REMOVED: &str = "invoice_tag_removed";
/// Topic for `InvoiceStatusUpdated` events.
pub const TOPIC_INVOICE_STATUS_UPDATED: &str = "invoice_status_updated";

// ============================================================================
// Bid policy topic constants
// ============================================================================

/// Topic for `BidTtlUpdated` events.
pub const TOPIC_BID_TTL_UPDATED: &str = "bid_ttl_updated";
/// Topic for `BidExpiryGraceUpdated` events.
pub const TOPIC_BID_EXPIRY_GRACE_UPDATED: &str = "bid_expiry_grace_updated";

// ============================================================================
// KYC and investor compliance topic constants
// ============================================================================

/// Topic for `InvestorVerified` events.
pub const TOPIC_INVESTOR_VERIFIED: &str = "investor_verified";
/// Topic for `KycSubmitted` events.
pub const TOPIC_KYC_SUBMITTED: &str = "kyc_submitted";
/// Topic for `KycVerified` events.
pub const TOPIC_KYC_VERIFIED: &str = "kyc_verified";
/// Topic for `KycRejected` events.
pub const TOPIC_KYC_REJECTED: &str = "kyc_rejected";
/// Topic for `KycRevoked` events.
pub const TOPIC_KYC_REVOKED: &str = "kyc_revoked";
/// Topic for `InvestorFrozen` events.
pub const TOPIC_INVESTOR_FROZEN: &str = "investor_frozen";
/// Topic for `InvestorUnfrozen` events.
pub const TOPIC_INVESTOR_UNFROZEN: &str = "investor_unfrozen";

// ============================================================================
// Admin lifecycle and operational topic constants
// ============================================================================

/// Topic for `AuditValidation` events.
pub const TOPIC_AUDIT_VALIDATION: &str = "audit_validation";
/// Topic for `AuditQuery` events.
pub const TOPIC_AUDIT_QUERY: &str = "audit_query";
/// Topic for `TtlExtended` events.
pub const TOPIC_TTL_EXTENDED: &str = "ttl_extended";
/// Topic for `AdminInitialized` events.
pub const TOPIC_ADMIN_INITIALIZED: &str = "admin_initialized";
/// Topic for `ProtocolInitialized` events.
pub const TOPIC_PROTOCOL_INITIALIZED: &str = "protocol_initialized";
/// Topic for `ScanItemFailed` events.
pub const TOPIC_SCAN_ITEM_FAILED: &str = "scan_item_failed";
/// Topic for `Paused` events.
pub const TOPIC_PAUSED: &str = "paused";
/// Topic for `Unpaused` events.
pub const TOPIC_UNPAUSED: &str = "unpaused";
/// Topic for `EmergencyWithdrawalInitiated` events.
pub const TOPIC_EMERGENCY_WITHDRAWAL_INITIATED: &str = "emergency_withdrawal_initiated";
/// Topic for `EmergencyWithdrawalExecuted` events.
pub const TOPIC_EMERGENCY_WITHDRAWAL_EXECUTED: &str = "emergency_withdrawal_executed";
/// Topic for `EmergencyWithdrawalCancelled` events.
pub const TOPIC_EMERGENCY_WITHDRAWAL_CANCELLED: &str = "emergency_withdrawal_cancelled";
/// Topic for `AdminSet` events.
pub const TOPIC_ADMIN_SET: &str = "admin_set";
/// Topic for `IncidentModeEntered` events.
pub const TOPIC_INCIDENT_MODE_ENTERED: &str = "incident_mode_entered";
/// Topic for `IncidentModeExited` events.
pub const TOPIC_INCIDENT_MODE_EXITED: &str = "incident_mode_exited";

// ============================================================================
// Backup and retention topic constants
// ============================================================================

/// Topic for `BackupCreated` events.
pub const TOPIC_BACKUP_CREATED: &str = "backup_created";
/// Topic for `BackupRestored` events.
pub const TOPIC_BACKUP_RESTORED: &str = "backup_restored";
/// Topic for `BackupValidated` events.
pub const TOPIC_BACKUP_VALIDATED: &str = "backup_validated";
/// Topic for `BackupArchived` events.
pub const TOPIC_BACKUP_ARCHIVED: &str = "backup_archived";
/// Topic for `RetentionPolicyUpdated` events.
pub const TOPIC_RETENTION_POLICY_UPDATED: &str = "retention_policy_updated";
/// Topic for `BackupsCleaned` events.
pub const TOPIC_BACKUPS_CLEANED: &str = "backups_cleaned";

// ============================================================================
// Fee, insurance and revenue topic constants
// ============================================================================

/// Topic for `InsuranceAdded` events.
pub const TOPIC_INSURANCE_ADDED: &str = "insurance_added";
/// Topic for `InsurancePremiumCollected` events.
pub const TOPIC_INSURANCE_PREMIUM_COLLECTED: &str = "insurance_premium_collected";
/// Topic for `InsuranceClaimed` events.
pub const TOPIC_INSURANCE_CLAIMED: &str = "insurance_claimed";
/// Topic for `PlatformFeeUpdated` events.
pub const TOPIC_PLATFORM_FEE_UPDATED: &str = "platform_fee_updated";
/// Topic for `FeeStructureUpdated` events.
pub const TOPIC_FEE_STRUCTURE_UPDATED: &str = "fee_structure_updated";
/// Topic for `PlatformFeeRouted` events.
pub const TOPIC_PLATFORM_FEE_ROUTED: &str = "platform_fee_routed";
/// Topic for `PlatformFeeConfigUpdated` events.
pub const TOPIC_PLATFORM_FEE_CONFIG_UPDATED: &str = "platform_fee_config_updated";
/// Topic for `TreasuryConfigured` events.
pub const TOPIC_TREASURY_CONFIGURED: &str = "treasury_configured";
/// Topic for `ProfitFeeBreakdown` events.
pub const TOPIC_PROFIT_FEE_BREAKDOWN: &str = "profit_fee_breakdown";
/// Topic for `RevenueDistributed` events.
pub const TOPIC_REVENUE_DISTRIBUTED: &str = "revenue_distributed";
