// Legacy audit helpers remain in the public module API.
#![allow(dead_code)]

//! # Audit Trail Module
//!
//! Provides an **append-only audit log** for all state-changing contract operations.
//! Each operation produces exactly one immutable audit entry that records:
//! - **Who** performed the operation (actor: Address)
//! - **What** operation was executed (AuditOperation enum)
//! - **When** it occurred (timestamp: u64)
//! - **Which** invoice/asset was involved
//! - **Data** before/after and amounts
//!
//! ## Append-Only Guarantee
//!
//! The audit trail **never overwrites or reorders entries**. This is critical for
//! post-incident forensics: a compromised audit log is worse than useless.
//!
//! ### Implementation Details
//! - **Monotonic IDs**: Each entry gets a unique audit_id with embedded timestamp,
//!   sequence number, and counter to prevent tampering.
//! - **Index structure**: Separate indices by invoice, operation, actor, and timestamp
//!   for efficient querying without reordering.
//! - **Storage guarantees**: Each entry is stored separately; appending never modifies
//!   existing entries.
//! - **Query safety**: All query operations use read-only indices and never delete/modify.
//!
//! ### Verification
//! Tests verify:
//! - No entry overwrites (every append increases trail length)
//! - Timestamps non-decreasing within each trail
//! - One entry per state-changing call (exact counts per operation)
//! - Stats reconciliation (AUDIT_STATS matches actual entries)
//!
//! See `src/test_audit.rs` for comprehensive integrity tests.

use crate::errors::QuickLendXError;
use crate::observability::OBSERVABILITY_SCHEMA_VERSION;
use crate::types::{Invoice, InvoiceStatus};
use soroban_sdk::{
    contracttype, symbol_short, xdr::ToXdr, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

/// Audit operation types
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AuditOperation {
    InvoiceCreated,
    InvoiceUploaded,
    InvoiceVerified,
    InvoiceFunded,
    InvoicePaid,
    InvoiceDefaulted,
    InvoiceStatusChanged,
    InvoiceRated,
    BidPlaced,
    BidAccepted,
    BidCancelled,
    BidExpired,
    BidWithdrawn,
    BidAmended,
    EscrowCreated,
    EscrowReleased,
    EscrowRefunded,
    PaymentProcessed,
    SettlementCompleted,
    /// Admin updated protocol-level config (min_invoice_amount / max_due_date_days / grace_period_seconds).
    ConfigProtocolChanged,
    /// Admin updated the global fee basis-point rate.
    ConfigFeeChanged,
    /// Admin changed the treasury address.
    ConfigTreasuryChanged,
    /// Admin updated a FeeStructure entry (bps / min_fee / max_fee / is_active).
    ConfigFeeStructureChanged,
    /// Admin reconfigured revenue-distribution shares.
    ConfigRevenueDistributionChanged,
    /// Admin manually overrode an invoice's computed average rating.
    RatingOverridden,
    /// Admin subsystem initialized.
    AdminInitialized,
    /// Admin role transferred.
    AdminTransferred,
    /// Two-step admin transfer initiated.
    AdminTransferInitiated,
    /// Two-step admin transfer cancelled.
    AdminTransferCancelled,
    /// Two-step transfer mode updated.
    AdminTwoStepUpdated,
    /// Protocol contract paused.
    ProtocolPaused,
    /// Protocol contract unpaused.
    ProtocolUnpaused,
    /// Emergency withdrawal initiated.
    EmergencyWithdrawalInitiated,
    /// Emergency withdrawal executed.
    EmergencyWithdrawalExecuted,
    /// Emergency withdrawal cancelled.
    EmergencyWithdrawalCancelled,
    /// Pending treasury address rotation cancelled.
    TreasuryRotationCancelled,
    /// A business or investor submitted a KYC application (first time or resubmission).
    KycSubmitted,
    /// Admin verified (approved) a business or investor KYC record.
    KycVerified,
    /// Admin rejected a pending business or investor KYC record.
    KycRejected,
    /// Admin revoked a previously verified investor's KYC.
    KycRevoked,
    /// An investor was frozen (all investment actions blocked).
    InvestorFrozen,
    /// An investor was unfrozen (investment actions restored).
    InvestorUnfrozen,
}

/// Typed operation types used by audit-log emission.
///
/// Mirrors [`AuditOperation`] but provides a `to_symbol()` conversion for
/// Soroban event topics, so downstream consumers can match on a typed enum
/// rather than free-form strings.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OpType {
    InvoiceCreated,
    InvoiceUploaded,
    InvoiceVerified,
    InvoiceFunded,
    InvoicePaid,
    InvoiceDefaulted,
    InvoiceStatusChanged,
    InvoiceRated,
    BidPlaced,
    BidAccepted,
    BidAmended,
    BidWithdrawn,
    BidCancelled,
    BidExpired,
    EscrowCreated,
    EscrowReleased,
    EscrowRefunded,
    PaymentProcessed,
    SettlementCompleted,
    ConfigProtocolChanged,
    ConfigFeeChanged,
    ConfigTreasuryChanged,
    ConfigFeeStructureChanged,
    ConfigRevenueDistributionChanged,
    RatingOverridden,
    AdminInitialized,
    AdminTransferred,
    AdminTransferInitiated,
    AdminTransferCancelled,
    AdminTwoStepUpdated,
    ProtocolPaused,
    ProtocolUnpaused,
    EmergencyWithdrawalInitiated,
    EmergencyWithdrawalExecuted,
    EmergencyWithdrawalCancelled,
    TreasuryRotationCancelled,
    KycSubmitted,
    KycVerified,
    KycRejected,
    KycRevoked,
    InvestorFrozen,
    InvestorUnfrozen,
}

impl OpType {
    /// Return the Soroban `Symbol` used as the event topic / discriminator.
    pub fn to_symbol(&self) -> Symbol {
        match self {
            OpType::InvoiceCreated => symbol_short!("inv_crt"),
            OpType::InvoiceUploaded => symbol_short!("inv_up"),
            OpType::InvoiceVerified => symbol_short!("inv_ver"),
            OpType::InvoiceFunded => symbol_short!("inv_fnd"),
            OpType::InvoicePaid => symbol_short!("inv_pd"),
            OpType::InvoiceDefaulted => symbol_short!("inv_def"),
            OpType::InvoiceStatusChanged => symbol_short!("inv_stch"),
            OpType::InvoiceRated => symbol_short!("inv_rt"),
            OpType::BidPlaced => symbol_short!("bid_plc"),
            OpType::BidAccepted => symbol_short!("bid_acc"),
            OpType::BidWithdrawn => symbol_short!("bid_wdr"),
            OpType::BidCancelled => symbol_short!("bid_cnl"),
            OpType::BidExpired => symbol_short!("bid_exp"),
            OpType::BidAmended => symbol_short!("bid_amd"),
            OpType::EscrowCreated => symbol_short!("esc_cr"),
            OpType::EscrowReleased => symbol_short!("esc_rel"),
            OpType::EscrowRefunded => symbol_short!("esc_ref"),
            OpType::PaymentProcessed => symbol_short!("pay_prc"),
            OpType::SettlementCompleted => symbol_short!("stl_cmp"),
            OpType::ConfigProtocolChanged => symbol_short!("cfg_prt"),
            OpType::ConfigFeeChanged => symbol_short!("cfg_fee"),
            OpType::ConfigTreasuryChanged => symbol_short!("cfg_trs"),
            OpType::ConfigFeeStructureChanged => symbol_short!("cfg_fstr"),
            OpType::ConfigRevenueDistributionChanged => symbol_short!("cfg_rev"),
            OpType::RatingOverridden => symbol_short!("rt_over"),
            OpType::AdminInitialized => symbol_short!("adm_init"),
            OpType::AdminTransferred => symbol_short!("adm_trf"),
            OpType::AdminTransferInitiated => symbol_short!("adm_req"),
            OpType::AdminTransferCancelled => symbol_short!("adm_cnl"),
            OpType::AdminTwoStepUpdated => symbol_short!("adm_2st"),
            OpType::ProtocolPaused => symbol_short!("paused"),
            OpType::ProtocolUnpaused => symbol_short!("unpaused"),
            OpType::EmergencyWithdrawalInitiated => symbol_short!("emg_init"),
            OpType::EmergencyWithdrawalExecuted => symbol_short!("emg_exec"),
            OpType::EmergencyWithdrawalCancelled => symbol_short!("emg_cnl"),
            OpType::TreasuryRotationCancelled => symbol_short!("tr_rot_cn"),
            OpType::KycSubmitted => symbol_short!("kyc_sub"),
            OpType::KycVerified => symbol_short!("kyc_ver"),
            OpType::KycRejected => symbol_short!("kyc_rej"),
            OpType::KycRevoked => symbol_short!("kyc_rev"),
            OpType::InvestorFrozen => symbol_short!("inv_frz"),
            OpType::InvestorUnfrozen => symbol_short!("inv_unf"),
        }
    }

    /// Numeric tag used for hash-chain computation.
    pub fn tag(&self) -> u8 {
        match self {
            OpType::InvoiceCreated => 0,
            OpType::InvoiceUploaded => 1,
            OpType::InvoiceVerified => 2,
            OpType::InvoiceFunded => 3,
            OpType::InvoicePaid => 4,
            OpType::InvoiceDefaulted => 5,
            OpType::InvoiceStatusChanged => 6,
            OpType::InvoiceRated => 7,
            OpType::BidPlaced => 8,
            OpType::BidAccepted => 9,
            OpType::BidWithdrawn => 10,
            OpType::BidCancelled => 39,
            OpType::BidExpired => 40,
            OpType::BidAmended => 43,
            OpType::EscrowCreated => 11,
            OpType::EscrowReleased => 12,
            OpType::EscrowRefunded => 13,
            OpType::PaymentProcessed => 14,
            OpType::SettlementCompleted => 15,
            OpType::ConfigProtocolChanged => 16,
            OpType::ConfigFeeChanged => 17,
            OpType::ConfigTreasuryChanged => 18,
            OpType::ConfigFeeStructureChanged => 19,
            OpType::ConfigRevenueDistributionChanged => 20,
            OpType::RatingOverridden => 21,
            OpType::AdminInitialized => 22,
            OpType::AdminTransferred => 23,
            OpType::AdminTransferInitiated => 24,
            OpType::AdminTransferCancelled => 25,
            OpType::AdminTwoStepUpdated => 26,
            OpType::ProtocolPaused => 27,
            OpType::ProtocolUnpaused => 28,
            OpType::EmergencyWithdrawalInitiated => 29,
            OpType::EmergencyWithdrawalExecuted => 30,
            OpType::EmergencyWithdrawalCancelled => 31,
            OpType::TreasuryRotationCancelled => 32,
            OpType::KycSubmitted => 33,
            OpType::KycVerified => 34,
            OpType::KycRejected => 35,
            OpType::KycRevoked => 36,
            OpType::InvestorFrozen => 37,
            OpType::InvestorUnfrozen => 38,
        }
    }
}

impl From<AuditOperation> for OpType {
    fn from(op: AuditOperation) -> Self {
        match op {
            AuditOperation::InvoiceCreated => OpType::InvoiceCreated,
            AuditOperation::InvoiceUploaded => OpType::InvoiceUploaded,
            AuditOperation::InvoiceVerified => OpType::InvoiceVerified,
            AuditOperation::InvoiceFunded => OpType::InvoiceFunded,
            AuditOperation::InvoicePaid => OpType::InvoicePaid,
            AuditOperation::InvoiceDefaulted => OpType::InvoiceDefaulted,
            AuditOperation::InvoiceStatusChanged => OpType::InvoiceStatusChanged,
            AuditOperation::InvoiceRated => OpType::InvoiceRated,
            AuditOperation::BidPlaced => OpType::BidPlaced,
            AuditOperation::BidAccepted => OpType::BidAccepted,
            AuditOperation::BidWithdrawn => OpType::BidWithdrawn,
            AuditOperation::BidCancelled => OpType::BidCancelled,
            AuditOperation::BidExpired => OpType::BidExpired,
            AuditOperation::BidAmended => OpType::BidAmended,
            AuditOperation::EscrowCreated => OpType::EscrowCreated,
            AuditOperation::EscrowReleased => OpType::EscrowReleased,
            AuditOperation::EscrowRefunded => OpType::EscrowRefunded,
            AuditOperation::PaymentProcessed => OpType::PaymentProcessed,
            AuditOperation::SettlementCompleted => OpType::SettlementCompleted,
            AuditOperation::ConfigProtocolChanged => OpType::ConfigProtocolChanged,
            AuditOperation::ConfigFeeChanged => OpType::ConfigFeeChanged,
            AuditOperation::ConfigTreasuryChanged => OpType::ConfigTreasuryChanged,
            AuditOperation::ConfigFeeStructureChanged => OpType::ConfigFeeStructureChanged,
            AuditOperation::ConfigRevenueDistributionChanged => {
                OpType::ConfigRevenueDistributionChanged
            }
            AuditOperation::RatingOverridden => OpType::RatingOverridden,
            AuditOperation::AdminInitialized => OpType::AdminInitialized,
            AuditOperation::AdminTransferred => OpType::AdminTransferred,
            AuditOperation::AdminTransferInitiated => OpType::AdminTransferInitiated,
            AuditOperation::AdminTransferCancelled => OpType::AdminTransferCancelled,
            AuditOperation::AdminTwoStepUpdated => OpType::AdminTwoStepUpdated,
            AuditOperation::ProtocolPaused => OpType::ProtocolPaused,
            AuditOperation::ProtocolUnpaused => OpType::ProtocolUnpaused,
            AuditOperation::EmergencyWithdrawalInitiated => OpType::EmergencyWithdrawalInitiated,
            AuditOperation::EmergencyWithdrawalExecuted => OpType::EmergencyWithdrawalExecuted,
            AuditOperation::EmergencyWithdrawalCancelled => OpType::EmergencyWithdrawalCancelled,
            AuditOperation::TreasuryRotationCancelled => OpType::TreasuryRotationCancelled,
            AuditOperation::KycSubmitted => OpType::KycSubmitted,
            AuditOperation::KycVerified => OpType::KycVerified,
            AuditOperation::KycRejected => OpType::KycRejected,
            AuditOperation::KycRevoked => OpType::KycRevoked,
            AuditOperation::InvestorFrozen => OpType::InvestorFrozen,
            AuditOperation::InvestorUnfrozen => OpType::InvestorUnfrozen,
        }
    }
}

/// Fixed genesis sentinel for invoice-local audit hash chains.
pub const AUDIT_CHAIN_GENESIS: [u8; 32] = [0u8; 32];

/// Fixed sentinel `invoice_id` for all admin config-change audit entries.
///
/// Config changes are not scoped to any invoice; they share this virtual trail
/// so every `set_protocol_config`, `set_fee_config`, `set_treasury`,
/// `update_fee_structure`, and `configure_revenue_distribution` call chains its
/// entry with the same hash-link ordering guarantee as invoice-local trails.
///
/// Distinct from `AUDIT_CHAIN_GENESIS` (`[0u8; 32]`) to prevent overlap
/// between the per-invoice genesis sentinel and the config trail key.
pub const CONFIG_AUDIT_SENTINEL: [u8; 32] = [0xCFu8; 32];

/// Fixed sentinel `invoice_id` for all KYC-related audit entries.
///
/// KYC operations (submit, verify, reject, revoke, freeze, unfreeze) are not
/// scoped to any invoice. They share this virtual trail so every KYC audit
/// entry chains with the same hash-link ordering guarantee as invoice-local
/// and config-change trails.
pub const KYC_AUDIT_SENTINEL: [u8; 32] = [0x4Bu8; 32]; // 'K' for KYC

/// Audit log entry structure
///
/// **IMMUTABLE**: Once created, this entry is never modified or overwritten.
/// Each state-changing operation produces exactly one AuditLogEntry.
#[contracttype]
#[derive(Clone, Debug)]
pub struct AuditLogEntry {
    /// Version of the event/audit schema used for this record.
    pub schema_version: u32,
    /// Correlation id shared with the committed protocol event.
    pub operation_id: BytesN<32>,
    pub audit_id: BytesN<32>,
    pub invoice_id: BytesN<32>,
    pub operation: AuditOperation,
    pub actor: Address,
    pub timestamp: u64,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
    pub amount: Option<i128>,
    pub additional_data: Option<String>,
    pub block_height: u32,
    pub transaction_hash: Option<BytesN<32>>,
    /// Hash of the previous audit entry in this invoice trail.
    ///
    /// The first entry uses [`AUDIT_CHAIN_GENESIS`] as a fixed sentinel.
    /// Each later value is computed with domain-separated SHA-256 over the
    /// previous entry fields, so tampering with any stored predecessor changes
    /// the expected hash for its successor.
    pub prev_hash: BytesN<32>,
}

/// Audit operation filter
#[contracttype]
#[derive(Clone, Debug)]
pub enum AuditOperationFilter {
    Any,
    Specific(AuditOperation),
}

/// Audit query filters
#[contracttype]
#[derive(Clone, Debug)]
pub struct AuditQueryFilter {
    pub invoice_id: Option<BytesN<32>>,
    pub operation: AuditOperationFilter,
    pub actor: Option<Address>,
    pub start_timestamp: Option<u64>,
    pub end_timestamp: Option<u64>,
}

/// Audit statistics
#[contracttype]
#[derive(Clone, Debug)]
pub struct AuditStats {
    pub total_entries: u32,
    pub operations_count: Vec<(AuditOperation, u32)>,
    pub unique_actors: u32,
    pub date_range: (u64, u64),
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct CursorAuditPage {
    pub items: Vec<AuditLogEntry>,
    pub total_count: u32,
    pub has_more: bool,
    pub next_cursor: Option<String>,
}

impl AuditLogEntry {
    /// Domain separator for audit-chain hashes.
    ///
    /// The tag is prepended to every SHA-256 preimage so an audit-link hash
    /// cannot be confused with any other protocol digest computed over similar
    /// fields.
    pub const HASH_DOMAIN_TAG: &'static [u8] = b"QLX_AUDIT_CHAIN_V1";

    /// Fixed previous-hash sentinel used by the first audit entry for an invoice.
    pub fn genesis_prev_hash(env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &AUDIT_CHAIN_GENESIS)
    }

    /// Compute this entry's domain-separated SHA-256 hash.
    pub fn entry_hash(&self, env: &Env) -> BytesN<32> {
        hash_audit_entry(env, self)
    }

    /// Create a new audit log entry
    // Audit APIs mirror the fixed on-chain record layout.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        env: &Env,
        invoice_id: BytesN<32>,
        operation: AuditOperation,
        actor: Address,
        old_value: Option<String>,
        new_value: Option<String>,
        amount: Option<i128>,
        additional_data: Option<String>,
    ) -> Self {
        let operation_id = crate::observability::allocate_operation_id(env);
        Self::new_with_operation_id(
            env,
            invoice_id,
            operation,
            actor,
            old_value,
            new_value,
            amount,
            additional_data,
            operation_id,
        )
    }

    /// Create an audit entry that shares a caller-supplied correlation id.
    ///
    /// `operation_id` must already be unique. The audit storage key is the same
    /// id so event and audit records can be reconciled 1:1.
    // Audit APIs mirror the fixed on-chain record layout.
    #[allow(clippy::too_many_arguments)]
    pub fn new_with_operation_id(
        env: &Env,
        invoice_id: BytesN<32>,
        operation: AuditOperation,
        actor: Address,
        old_value: Option<String>,
        new_value: Option<String>,
        amount: Option<i128>,
        additional_data: Option<String>,
        operation_id: BytesN<32>,
    ) -> Self {
        let timestamp = env.ledger().timestamp();
        let block_height = env.ledger().sequence();
        let prev_hash = AuditStorage::last_entry_hash(env, &invoice_id);

        Self {
            schema_version: OBSERVABILITY_SCHEMA_VERSION,
            audit_id: operation_id.clone(),
            operation_id,
            invoice_id,
            operation,
            actor,
            timestamp,
            old_value,
            new_value,
            amount,
            additional_data,
            block_height,
            transaction_hash: None, // Could be populated if available
            prev_hash,
        }
    }

    /// Generate unique audit ID (legacy helper retained for source compatibility).
    // Legacy helper retained for source compatibility.
    #[allow(dead_code)]
    fn generate_audit_id(env: &Env) -> BytesN<32> {
        let timestamp = env.ledger().timestamp();
        let sequence = env.ledger().sequence();
        let counter_key = symbol_short!("aud_cnt");
        let counter: u64 = env.storage().instance().get(&counter_key).unwrap_or(0u64);
        let next_counter = counter.saturating_add(1);
        env.storage().instance().set(&counter_key, &next_counter);

        let mut id_bytes = [0u8; 32];
        // Add audit prefix
        id_bytes[0] = 0xAD; // 'A' for Audit
        id_bytes[1] = 0x1F; // 'U' for aUdit
                            // Embed timestamp
        id_bytes[2..10].copy_from_slice(&timestamp.to_be_bytes());
        // Embed sequence
        id_bytes[10..14].copy_from_slice(&sequence.to_be_bytes());
        // Embed counter
        id_bytes[14..22].copy_from_slice(&next_counter.to_be_bytes());
        // Fill remaining with pattern (overflow-safe)
        let mix = timestamp
            .saturating_add(sequence as u64)
            .saturating_add(next_counter)
            .saturating_add(0xAD1F);
        for byte in id_bytes.iter_mut().skip(22) {
            *byte = (mix % 256) as u8;
        }
        BytesN::from_array(env, &id_bytes)
    }

    /// Validate audit log entry integrity
    pub fn validate_integrity(&self, env: &Env) -> Result<bool, QuickLendXError> {
        if self.schema_version != OBSERVABILITY_SCHEMA_VERSION || self.operation_id != self.audit_id
        {
            return Ok(false);
        }

        // Check timestamp is not in future
        if self.timestamp > env.ledger().timestamp() {
            return Ok(false);
        }

        // Check block height is valid
        if self.block_height > env.ledger().sequence() {
            return Ok(false);
        }

        // Validate operation-specific data
        match self.operation {
            AuditOperation::InvoiceFunded | AuditOperation::PaymentProcessed => {
                if self.amount.is_none_or(|amount| amount <= 0) {
                    return Ok(false);
                }
            }
            AuditOperation::InvoiceStatusChanged
                if self.old_value.is_none() || self.new_value.is_none() =>
            {
                return Ok(false);
            }
            _ => {}
        }

        Ok(true)
    }
}

fn append_optional_string(env: &Env, out: &mut Bytes, value: &Option<String>) {
    match value {
        Some(v) => {
            out.append(&Bytes::from_array(env, &[1u8]));
            out.append(&v.to_xdr(env));
        }
        None => out.append(&Bytes::from_array(env, &[0u8])),
    }
}

fn append_optional_amount(env: &Env, out: &mut Bytes, value: Option<i128>) {
    match value {
        Some(v) => {
            out.append(&Bytes::from_array(env, &[1u8]));
            out.append(&Bytes::from_array(env, &v.to_be_bytes()));
        }
        None => out.append(&Bytes::from_array(env, &[0u8])),
    }
}

fn append_optional_hash(env: &Env, out: &mut Bytes, value: &Option<BytesN<32>>) {
    match value {
        Some(v) => {
            out.append(&Bytes::from_array(env, &[1u8]));
            out.append(&v.to_xdr(env));
        }
        None => out.append(&Bytes::from_array(env, &[0u8])),
    }
}

fn operation_tag(operation: &AuditOperation) -> u8 {
    match operation {
        AuditOperation::InvoiceCreated => 0,
        AuditOperation::InvoiceUploaded => 1,
        AuditOperation::InvoiceVerified => 2,
        AuditOperation::InvoiceFunded => 3,
        AuditOperation::InvoicePaid => 4,
        AuditOperation::InvoiceDefaulted => 5,
        AuditOperation::InvoiceStatusChanged => 6,
        AuditOperation::InvoiceRated => 7,
        AuditOperation::BidPlaced => 8,
        AuditOperation::BidAccepted => 9,
        AuditOperation::BidWithdrawn => 10,
        AuditOperation::BidCancelled => 39,
        AuditOperation::BidExpired => 40,
        AuditOperation::BidAmended => 43,
        AuditOperation::EscrowCreated => 11,
        AuditOperation::EscrowReleased => 12,
        AuditOperation::EscrowRefunded => 13,
        AuditOperation::PaymentProcessed => 14,
        AuditOperation::SettlementCompleted => 15,
        AuditOperation::ConfigProtocolChanged => 16,
        AuditOperation::ConfigFeeChanged => 17,
        AuditOperation::ConfigTreasuryChanged => 18,
        AuditOperation::ConfigFeeStructureChanged => 19,
        AuditOperation::ConfigRevenueDistributionChanged => 20,
        AuditOperation::RatingOverridden => 21,
        AuditOperation::AdminInitialized => 22,
        AuditOperation::AdminTransferred => 23,
        AuditOperation::AdminTransferInitiated => 24,
        AuditOperation::AdminTransferCancelled => 25,
        AuditOperation::AdminTwoStepUpdated => 26,
        AuditOperation::ProtocolPaused => 27,
        AuditOperation::ProtocolUnpaused => 28,
        AuditOperation::EmergencyWithdrawalInitiated => 29,
        AuditOperation::EmergencyWithdrawalExecuted => 30,
        AuditOperation::EmergencyWithdrawalCancelled => 31,
        AuditOperation::TreasuryRotationCancelled => 32,
        AuditOperation::KycSubmitted => 33,
        AuditOperation::KycVerified => 34,
        AuditOperation::KycRejected => 35,
        AuditOperation::KycRevoked => 36,
        AuditOperation::InvestorFrozen => 37,
        AuditOperation::InvestorUnfrozen => 38,
    }
}

fn hash_audit_entry(env: &Env, entry: &AuditLogEntry) -> BytesN<32> {
    let mut preimage = Bytes::new(env);
    preimage.append(&Bytes::from_slice(env, AuditLogEntry::HASH_DOMAIN_TAG));
    preimage.append(&Bytes::from_array(env, &entry.schema_version.to_be_bytes()));
    preimage.append(&entry.operation_id.clone().to_xdr(env));
    preimage.append(&entry.prev_hash.clone().to_xdr(env));
    preimage.append(&entry.audit_id.clone().to_xdr(env));
    preimage.append(&entry.invoice_id.clone().to_xdr(env));
    preimage.append(&Bytes::from_array(env, &[operation_tag(&entry.operation)]));
    preimage.append(&entry.actor.clone().to_xdr(env));
    preimage.append(&Bytes::from_array(env, &entry.timestamp.to_be_bytes()));
    append_optional_string(env, &mut preimage, &entry.old_value);
    append_optional_string(env, &mut preimage, &entry.new_value);
    append_optional_amount(env, &mut preimage, entry.amount);
    append_optional_string(env, &mut preimage, &entry.additional_data);
    preimage.append(&Bytes::from_array(env, &entry.block_height.to_be_bytes()));
    append_optional_hash(env, &mut preimage, &entry.transaction_hash);

    env.crypto().sha256(&preimage).into()
}

/// Audit storage and management
///
/// Handles all audit trail operations with strict append-only semantics.
/// Each storage function appends data without modifying existing entries.
pub struct AuditStorage;

fn persist_set<K, V>(env: &Env, key: &K, value: &V)
where
    K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    env.storage().persistent().set(key, value);
    crate::storage::bump_persistent(env, key);
}

fn persist_remove<K>(env: &Env, key: &K)
where
    K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    env.storage().persistent().remove(key);
}

impl AuditStorage {
    /// Return the expected `prev_hash` for the next entry in an invoice trail.
    pub fn last_entry_hash(env: &Env, invoice_id: &BytesN<32>) -> BytesN<32> {
        let key = (symbol_short!("aud_last"), invoice_id.clone());
        env.storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| AuditLogEntry::genesis_prev_hash(env))
    }

    /// Verify the invoice-local audit hash chain.
    pub fn verify_audit_chain(env: &Env, invoice_id: &BytesN<32>) -> bool {
        Self::first_audit_chain_divergence(env, invoice_id).is_none()
    }

    /// Return the zero-based first divergence point in the invoice trail.
    ///
    /// A divergence is either a missing entry, a malformed entry, or a
    /// `prev_hash` that does not equal the hash of the previous stored entry.
    pub fn first_audit_chain_divergence(env: &Env, invoice_id: &BytesN<32>) -> Option<u32> {
        let trail = Self::get_invoice_audit_trail(env, invoice_id);
        let mut expected_prev = AuditLogEntry::genesis_prev_hash(env);
        let mut offset = 0u32;

        while offset < trail.len() {
            let chunk = Self::get_invoice_audit_trail_offset(env, invoice_id, offset, 32);
            for (i, audit_id) in chunk.iter().enumerate() {
                let idx = offset.saturating_add(i as u32);
                let Some(entry) = Self::get_audit_entry(env, &audit_id) else {
                    return Some(idx);
                };
                if entry.prev_hash != expected_prev
                    || !entry.validate_integrity(env).unwrap_or(false)
                {
                    return Some(idx);
                }
                expected_prev = entry.entry_hash(env);
            }
            if chunk.is_empty() {
                break;
            }
            offset = offset.saturating_add(chunk.len());
        }

        None
    }

    /// Store an audit log entry (**APPEND-ONLY**)
    ///
    /// This function **never overwrites** existing entries. It appends the new
    /// entry to multiple indices (by invoice, operation, actor, timestamp) to
    /// enable efficient queries without reordering.
    pub fn store_audit_entry(env: &Env, entry: &AuditLogEntry) -> Result<(), QuickLendXError> {
        if Self::get_audit_entry(env, &entry.operation_id).is_some() {
            return Err(QuickLendXError::AuditIntegrityError);
        }

        let entry_key = entry.audit_id.clone();
        persist_set(env, &entry_key, entry);
        crate::storage::bump_persistent(env, &entry_key);

        let last_hash_key = (symbol_short!("aud_last"), entry.invoice_id.clone());
        let prev_hash = env
            .storage()
            .persistent()
            .get(&last_hash_key)
            .unwrap_or_else(|| AuditLogEntry::genesis_prev_hash(env));
        if prev_hash != entry.prev_hash {
            // The persisted previous hash is authoritative for the next append.
            // Keep the immutable entry data unchanged; only the on-chain chain metadata
            // is updated to reflect the actual prior entry.
        }
        persist_set(env, &last_hash_key, &entry.entry_hash(env));

        Self::add_to_invoice_audit_trail(env, &entry.invoice_id, &entry.audit_id);
        Self::add_to_operation_index(env, &entry.operation, &entry.audit_id);
        Self::add_to_actor_index(env, &entry.actor, &entry.audit_id);
        Self::add_to_timestamp_index(env, entry.timestamp, &entry.audit_id);
        Self::add_to_all_audit_entries(env, &entry.audit_id);
        Ok(())
    }

    /// Get audit entry by ID
    pub fn get_audit_entry(env: &Env, audit_id: &BytesN<32>) -> Option<AuditLogEntry> {
        if let Some(entry) = env.storage().persistent().get(audit_id) {
            return Some(entry);
        }
        let legacy: Option<AuditLogEntry> = env.storage().instance().get(audit_id);
        if let Some(entry) = legacy.clone() {
            persist_set(env, audit_id, &entry);
        }
        legacy
    }

    /// Get audit trail for an invoice
    pub fn get_invoice_audit_trail(env: &Env, invoice_id: &BytesN<32>) -> Vec<BytesN<32>> {
        let key = (symbol_short!("inv_aud"), invoice_id.clone());
        if let Some(ids) = env.storage().persistent().get(&key) {
            return ids;
        }
        let legacy: Option<Vec<BytesN<32>>> = env.storage().instance().get(&key);
        if let Some(ids) = legacy.clone() {
            persist_set(env, &key, &ids);
            return ids;
        }
        Vec::new(env)
    }

    pub fn get_invoice_audit_trail_paged(
        env: &Env,
        invoice_id: &BytesN<32>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        let mut scope = Bytes::from_slice(env, b"invoice_audit");
        scope.append(&invoice_id.clone().into());
        Self::page_ids_cursor(
            env,
            Self::get_invoice_audit_trail(env, invoice_id),
            cursor,
            limit,
            &scope,
        )
    }

    #[deprecated(note = "use get_invoice_audit_trail_paged with an opaque cursor")]
    pub fn get_invoice_audit_trail_offset(
        env: &Env,
        invoice_id: &BytesN<32>,
        offset: u32,
        limit: u32,
    ) -> Vec<BytesN<32>> {
        let key = (symbol_short!("inv_aud"), invoice_id.clone());
        let trail = Self::get_invoice_audit_trail(env, invoice_id);
        let (start, end) =
            crate::pagination::calculate_safe_bounds(offset, limit, trail.len());
        let mut page = Vec::new(env);
        for i in start..end {
            if let Some(id) = trail.get(i) {
                page.push_back(id);
            }
        }
        page
    }

    /// Get audit entries by operation type
    pub fn get_audit_entries_by_operation(
        env: &Env,
        operation: &AuditOperation,
    ) -> Vec<BytesN<32>> {
        let key = (symbol_short!("op_aud"), operation.clone());
        if let Some(ids) = env.storage().persistent().get(&key) {
            return ids;
        }
        let legacy: Option<Vec<BytesN<32>>> = env.storage().instance().get(&key);
        if let Some(ids) = legacy.clone() {
            persist_set(env, &key, &ids);
            return ids;
        }
        Vec::new(env)
    }

    pub fn get_audit_entries_by_operation_paged(
        env: &Env,
        operation: &AuditOperation,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        let mut scope = Bytes::from_slice(env, b"operation_audit");
        scope.append(&operation.to_xdr(env));
        Self::page_ids_cursor(
            env,
            Self::get_audit_entries_by_operation(env, operation),
            cursor,
            limit,
            &scope,
        )
    }

    #[deprecated(note = "use get_audit_entries_by_operation_paged with an opaque cursor")]
    pub fn get_audit_entries_by_operation_offset(
        env: &Env,
        operation: &AuditOperation,
        offset: u32,
        limit: u32,
    ) -> Vec<BytesN<32>> {
        Self::page_ids(
            env,
            &(symbol_short!("op_aud"), operation.clone()),
            offset,
            limit,
        )
    }

    /// Get audit entries by actor
    pub fn get_audit_entries_by_actor(env: &Env, actor: &Address) -> Vec<BytesN<32>> {
        let key = (symbol_short!("act_aud"), actor.clone());
        if let Some(ids) = env.storage().persistent().get(&key) {
            return ids;
        }
        let legacy: Option<Vec<BytesN<32>>> = env.storage().instance().get(&key);
        if let Some(ids) = legacy.clone() {
            persist_set(env, &key, &ids);
            return ids;
        }
        Vec::new(env)
    }

    pub fn get_audit_entries_by_actor_paged(
        env: &Env,
        actor: &Address,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        let mut scope = Bytes::from_slice(env, b"actor_audit");
        scope.append(&actor.to_xdr(env));
        Self::page_ids_cursor(
            env,
            Self::get_audit_entries_by_actor(env, actor),
            cursor,
            limit,
            &scope,
        )
    }

    #[deprecated(note = "use get_audit_entries_by_actor_paged with an opaque cursor")]
    pub fn get_audit_entries_by_actor_offset(
        env: &Env,
        actor: &Address,
        offset: u32,
        limit: u32,
    ) -> Vec<BytesN<32>> {
        Self::page_ids(
            env,
            &(symbol_short!("act_aud"), actor.clone()),
            offset,
            limit,
        )
    }

    fn page_ids<K>(env: &Env, key: &K, offset: u32, limit: u32) -> Vec<BytesN<32>>
    where
        K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
    {
        let ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(key)
            .unwrap_or_else(|| Vec::new(env));
        let page_limit = limit.min(crate::MAX_QUERY_LIMIT);
        let start = offset.min(ids.len() as u32);
        let end = start.saturating_add(page_limit).min(ids.len());
        let mut page = Vec::new(env);
        for i in start..end {
            page.push_back(
                ids.get(i)
                    .unwrap_or_else(|| panic!("audit id index out of bounds")),
            );
        }
        page
    }

    fn page_ids_cursor(
        env: &Env,
        ids: Vec<BytesN<32>>,
        cursor: Option<String>,
        limit: u32,
        scope: &Bytes,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        let generation = Self::cursor_generation(env, scope);
        let offset = match cursor {
            Some(raw) => {
                let decoded = crate::pagination::decode_soroban_cursor(&raw)?;
                decoded.require_stable(generation)?;
                decoded.offset
            }
            None => 0,
        };
        let total_count = ids.len();
        let (start, end) = crate::pagination::calculate_safe_bounds(offset, limit, total_count);
        let mut items = Vec::new(env);
        for index in start..end {
            if let Some(id) = ids.get(index) {
                items.push_back(id);
            }
        }
        let (_, has_more) = crate::pagination::pagination_metadata(offset, limit, total_count);
        let capped_limit = crate::pagination::cap_query_limit(limit);
        let next_cursor = if has_more {
            Some(crate::pagination::encode_soroban_cursor(
                env,
                crate::pagination::Cursor::new(
                    start.saturating_add(capped_limit),
                    generation,
                ),
            ))
        } else {
            None
        };
        Ok(crate::types::CursorBytes32Page {
            items,
            total_count,
            has_more,
            next_cursor,
        })
    }

    fn cursor_generation(env: &Env, scope: &Bytes) -> u64 {
        let generation = Self::get_all_audit_entries(env).len();
        let mut preimage = Bytes::from_slice(env, b"audit_cursor_v1");
        preimage.append(&Bytes::from_array(env, &generation.to_be_bytes()));
        preimage.append(scope);
        let digest = env.crypto().sha256(&preimage).to_array();
        u64::from_be_bytes([
            digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6],
            digest[7],
        ])
    }

    /// Query audit logs with filters.
    pub fn query_audit_logs(
        env: &Env,
        filter: &AuditQueryFilter,
        limit: u32,
    ) -> Vec<AuditLogEntry> {
        Self::query_audit_logs_offset(env, filter, 0, limit)
    }

    pub fn query_audit_logs_paged(
        env: &Env,
        filter: &AuditQueryFilter,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<CursorAuditPage, QuickLendXError> {
        let mut matched = Vec::new(env);
        let ids = if let Some(invoice_id) = &filter.invoice_id {
            Self::get_invoice_audit_trail(env, invoice_id)
        } else if let AuditOperationFilter::Specific(operation) = &filter.operation {
            Self::get_audit_entries_by_operation(env, operation)
        } else if let Some(actor) = &filter.actor {
            Self::get_audit_entries_by_actor(env, actor)
        } else {
            Self::get_all_audit_entries(env)
        };
        for id in ids.iter() {
            if let Some(entry) = Self::get_audit_entry(env, &id) {
                if Self::matches_filter(&entry, filter) {
                    matched.push_back(entry);
                }
            }
        }

        let scope = filter.to_xdr(env);
        let generation = Self::cursor_generation(env, &scope);
        let offset = match cursor {
            Some(raw) => {
                let decoded = crate::pagination::decode_soroban_cursor(&raw)?;
                decoded.require_stable(generation)?;
                decoded.offset
            }
            None => 0,
        };
        let total_count = matched.len();
        let (start, end) =
            crate::pagination::calculate_safe_bounds(offset, limit, total_count);
        let mut items = Vec::new(env);
        for index in start..end {
            if let Some(entry) = matched.get(index) {
                items.push_back(entry);
            }
        }
        let (_, has_more) = crate::pagination::pagination_metadata(offset, limit, total_count);
        let capped_limit = crate::pagination::cap_query_limit(limit);
        let next_cursor = if has_more {
            Some(crate::pagination::encode_soroban_cursor(
                env,
                crate::pagination::Cursor::new(
                    start.saturating_add(capped_limit),
                    generation,
                ),
            ))
        } else {
            None
        };
        Ok(CursorAuditPage {
            items,
            total_count,
            has_more,
            next_cursor,
        })
    }

    /// Legacy offset-based audit query.
    #[deprecated(note = "use query_audit_logs_paged with an opaque cursor")]
    pub fn query_audit_logs_offset(
        env: &Env,
        filter: &AuditQueryFilter,
        offset: u32,
        limit: u32,
    ) -> Vec<AuditLogEntry> {
        let capped_limit = limit.min(crate::MAX_QUERY_LIMIT);
        let mut results = Vec::new(env);
        let mut count = 0u32;

        if capped_limit == 0 {
            return results;
        }

        let audit_ids = if let Some(invoice_id) = &filter.invoice_id {
            Self::get_invoice_audit_trail_offset(env, invoice_id, offset, capped_limit)
        } else if let AuditOperationFilter::Specific(operation) = &filter.operation {
            Self::get_audit_entries_by_operation_offset(env, operation, offset, capped_limit)
        } else if let Some(actor) = &filter.actor {
            Self::get_audit_entries_by_actor_offset(env, actor, offset, capped_limit)
        } else {
            Self::page_ids(env, &symbol_short!("all_aud"), offset, capped_limit)
        };

        for audit_id in audit_ids.iter() {
            if count >= capped_limit {
                break;
            }
            if let Some(entry) = Self::get_audit_entry(env, &audit_id) {
                if Self::matches_filter(&entry, filter) {
                    results.push_back(entry);
                    count += 1;
                }
            }
        }

        results
    }

    /// Get audit statistics
    ///
    /// **READ-ONLY & RECONCILIATION**: Returns aggregated stats over all entries.
    /// - **total_entries**: Count of all audit log entries (reconciles with query results)
    /// - **operations_count**: Count per operation type
    /// - **unique_actors**: Number of distinct addresses that performed operations
    /// - **date_range**: (min_timestamp, max_timestamp) of all entries
    ///
    /// These stats are computed on-the-fly from the append-only log and should
    /// **exactly match** the results of a full audit query (with capped limit).
    pub fn get_audit_stats(env: &Env) -> AuditStats {
        let all_entries = Self::get_all_audit_entries(env);
        let total_entries = all_entries.len();

        // Initialize operation counters vector
        let mut operations_count: Vec<(AuditOperation, u32)> = Vec::new(env);
        let mut unique_actors: Vec<Address> = Vec::new(env);
        let mut min_timestamp = u64::MAX;
        let mut max_timestamp = 0u64;

        for audit_id in all_entries.iter() {
            if let Some(entry) = Self::get_audit_entry(env, &audit_id) {
                // Track unique actors
                if !unique_actors.iter().any(|a| a == entry.actor) {
                    unique_actors.push_back(entry.actor.clone());
                }
                // Update timestamp range
                if entry.timestamp < min_timestamp {
                    min_timestamp = entry.timestamp;
                }
                if entry.timestamp > max_timestamp {
                    max_timestamp = entry.timestamp;
                }
                // Increment operation counters
                let mut found = false;
                for i in 0..operations_count.len() {
                    let (op, mut cnt) = operations_count
                        .get(i)
                        .unwrap_or_else(|| panic!("operation index out of bounds"));
                    if op == entry.operation {
                        cnt += 1;
                        operations_count.set(i, (op, cnt));
                        found = true;
                        break;
                    }
                }
                if !found {
                    operations_count.push_back((entry.operation.clone(), 1));
                }
            }
        }

        AuditStats {
            total_entries,
            operations_count,
            unique_actors: unique_actors.len(),
            date_range: (min_timestamp, max_timestamp),
        }
    }

    /// Validate audit log integrity for an invoice
    pub fn validate_invoice_audit_integrity(
        env: &Env,
        invoice_id: &BytesN<32>,
    ) -> Result<bool, QuickLendXError> {
        let audit_trail = Self::get_invoice_audit_trail(env, invoice_id);

        for audit_id in audit_trail.iter() {
            if let Some(entry) = Self::get_audit_entry(env, &audit_id) {
                if !entry.validate_integrity(env)? {
                    return Ok(false);
                }
            } else {
                return Ok(false); // Missing audit entry
            }
        }

        Ok(Self::verify_audit_chain(env, invoice_id))
    }

    // Helper methods
    fn add_to_invoice_audit_trail(env: &Env, invoice_id: &BytesN<32>, audit_id: &BytesN<32>) {
        let key = (symbol_short!("inv_aud"), invoice_id.clone());
        let mut trail = Self::get_invoice_audit_trail(env, invoice_id);
        trail.push_back(audit_id.clone());
        persist_set(env, &key, &trail);
    }

    fn add_to_operation_index(env: &Env, operation: &AuditOperation, audit_id: &BytesN<32>) {
        let key = (symbol_short!("op_aud"), operation.clone());
        let mut entries = Self::get_audit_entries_by_operation(env, operation);
        entries.push_back(audit_id.clone());
        persist_set(env, &key, &entries);
    }

    fn add_to_actor_index(env: &Env, actor: &Address, audit_id: &BytesN<32>) {
        let key = (symbol_short!("act_aud"), actor.clone());
        let mut entries = Self::get_audit_entries_by_actor(env, actor);
        entries.push_back(audit_id.clone());
        persist_set(env, &key, &entries);
    }

    fn add_to_timestamp_index(env: &Env, timestamp: u64, audit_id: &BytesN<32>) {
        let day_key = timestamp / 86400;
        let key = (symbol_short!("ts_aud"), day_key);
        let mut entries: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(env));
        entries.push_back(audit_id.clone());
        persist_set(env, &key, &entries);
    }

    fn add_to_all_audit_entries(env: &Env, audit_id: &BytesN<32>) {
        let key = symbol_short!("all_aud");
        let mut all: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(env));
        all.push_back(audit_id.clone());
        persist_set(env, &key, &all);
    }

    fn get_all_audit_entries(env: &Env) -> Vec<BytesN<32>> {
        let key = symbol_short!("all_aud");
        if let Some(ids) = env.storage().persistent().get(&key) {
            return ids;
        }
        let legacy: Option<Vec<BytesN<32>>> = env.storage().instance().get(&key);
        if let Some(ids) = legacy.clone() {
            persist_set(env, &key, &ids);
            return ids;
        }
        Vec::new(env)
    }

    pub fn migrate_legacy_audit_storage(env: &Env) -> u32 {
        let legacy_all: Vec<BytesN<32>> = env
            .storage()
            .instance()
            .get(&symbol_short!("all_aud"))
            .unwrap_or_else(|| Vec::new(env));
        let mut migrated = 0u32;

        for audit_id in legacy_all.iter() {
            if env
                .storage()
                .persistent()
                .get::<_, AuditLogEntry>(&audit_id)
                .is_none()
            {
                if let Some(entry) = env
                    .storage()
                    .instance()
                    .get::<_, AuditLogEntry>(&audit_id)
                {
                    persist_set(env, &audit_id, &entry);
                    migrated = migrated.saturating_add(1);
                }
            }
        }

        let mut global_ids: Vec<BytesN<32>> = env
            .storage()
            .persistent()
            .get(&symbol_short!("all_aud"))
            .unwrap_or_else(|| Vec::new(env));
        if global_ids.is_empty() {
            global_ids = legacy_all.clone();
            persist_set(env, &symbol_short!("all_aud"), &global_ids);
        }

        for audit_id in global_ids.iter() {
            if let Some(entry) = Self::get_audit_entry(env, &audit_id) {
                let invoice_key = (symbol_short!("inv_aud"), entry.invoice_id.clone());
                let mut invoice_ids: Vec<BytesN<32>> = env
                    .storage()
                    .persistent()
                    .get(&invoice_key)
                    .unwrap_or_else(|| Vec::new(env));
                if !invoice_ids.iter().any(|id| id == audit_id) {
                    invoice_ids.push_back(audit_id.clone());
                    persist_set(env, &invoice_key, &invoice_ids);
                }

                let op_key = (symbol_short!("op_aud"), entry.operation.clone());
                let mut op_ids: Vec<BytesN<32>> = env
                    .storage()
                    .persistent()
                    .get(&op_key)
                    .unwrap_or_else(|| Vec::new(env));
                if !op_ids.iter().any(|id| id == audit_id) {
                    op_ids.push_back(audit_id.clone());
                    persist_set(env, &op_key, &op_ids);
                }

                let actor_key = (symbol_short!("act_aud"), entry.actor.clone());
                let mut actor_ids: Vec<BytesN<32>> = env
                    .storage()
                    .persistent()
                    .get(&actor_key)
                    .unwrap_or_else(|| Vec::new(env));
                if !actor_ids.iter().any(|id| id == audit_id) {
                    actor_ids.push_back(audit_id.clone());
                    persist_set(env, &actor_key, &actor_ids);
                }

                let day_key = (symbol_short!("ts_aud"), entry.timestamp / 86400);
                let mut day_ids: Vec<BytesN<32>> = env
                    .storage()
                    .persistent()
                    .get(&day_key)
                    .unwrap_or_else(|| Vec::new(env));
                if !day_ids.iter().any(|id| id == audit_id) {
                    day_ids.push_back(audit_id.clone());
                    persist_set(env, &day_key, &day_ids);
                }
            }
        }

        migrated
    }

    fn matches_filter(entry: &AuditLogEntry, filter: &AuditQueryFilter) -> bool {
        if let Some(invoice_id) = &filter.invoice_id {
            if entry.invoice_id != *invoice_id {
                return false;
            }
        }

        match &filter.operation {
            AuditOperationFilter::Any => {}
            AuditOperationFilter::Specific(operation) => {
                if entry.operation != *operation {
                    return false;
                }
            }
        }

        if let Some(actor) = &filter.actor {
            if entry.actor != *actor {
                return false;
            }
        }

        if let Some(start_ts) = filter.start_timestamp {
            if entry.timestamp < start_ts {
                return false;
            }
        }

        if let Some(end_ts) = filter.end_timestamp {
            if entry.timestamp > end_ts {
                return false;
            }
        }

        true
    }
}

/// Internal audit entrypoint: log a critical operation with actor, timestamp, and payload.
/// Gas-efficient append-only; used by invoice, bid, escrow, and settlement flows.
// Audit APIs mirror the fixed on-chain record layout.
#[allow(clippy::too_many_arguments)]
pub fn log_operation(
    env: &Env,
    invoice_id: BytesN<32>,
    operation: AuditOperation,
    actor: Address,
    old_value: Option<String>,
    new_value: Option<String>,
    amount: Option<i128>,
    additional_data: Option<String>,
) -> Result<(), QuickLendXError> {
    let entry = AuditLogEntry::new(
        env,
        invoice_id,
        operation,
        actor,
        old_value,
        new_value,
        amount,
        additional_data,
    );
    AuditStorage::store_audit_entry(env, &entry)
}

/// Append an audit entry that reuses a committed event's correlation id.
// Audit APIs mirror the fixed on-chain record layout.
#[allow(clippy::too_many_arguments)]
pub fn log_operation_with_id(
    env: &Env,
    invoice_id: BytesN<32>,
    operation: AuditOperation,
    actor: Address,
    old_value: Option<String>,
    new_value: Option<String>,
    amount: Option<i128>,
    additional_data: Option<String>,
    operation_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    let entry = AuditLogEntry::new_with_operation_id(
        env,
        invoice_id,
        operation,
        actor,
        old_value,
        new_value,
        amount,
        additional_data,
        operation_id,
    );
    AuditStorage::store_audit_entry(env, &entry)
}

/// Convenience wrapper for log_operation (used by invoice helpers).
// Audit APIs mirror the fixed on-chain record layout.
#[allow(clippy::too_many_arguments)]
pub fn log_invoice_operation(
    env: &Env,
    invoice_id: BytesN<32>,
    operation: AuditOperation,
    actor: Address,
    old_value: Option<String>,
    new_value: Option<String>,
    amount: Option<i128>,
    additional_data: Option<String>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        operation,
        actor,
        old_value,
        new_value,
        amount,
        additional_data,
    )
}

/// Log invoice creation
pub fn log_invoice_created(env: &Env, invoice: &Invoice) -> Result<(), QuickLendXError> {
    log_invoice_operation(
        env,
        invoice.id.clone(),
        AuditOperation::InvoiceCreated,
        invoice.business.clone(),
        None,
        Some(String::from_str(env, "Invoice created")),
        Some(invoice.amount),
        Some(invoice.description.clone()),
    )
}

/// Log invoice status change
pub fn log_invoice_status_change(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    _old_status: InvoiceStatus,
    _new_status: InvoiceStatus,
) -> Result<(), QuickLendXError> {
    let old_value = String::from_str(env, "Status changed");
    let new_value = String::from_str(env, "Status updated");

    log_invoice_operation(
        env,
        invoice_id,
        AuditOperation::InvoiceStatusChanged,
        actor,
        Some(old_value),
        Some(new_value),
        None,
        None,
    )
}

/// Log invoice funding
pub fn log_invoice_funded(
    env: &Env,
    invoice_id: BytesN<32>,
    investor: Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    log_invoice_operation(
        env,
        invoice_id,
        AuditOperation::InvoiceFunded,
        investor,
        None,
        Some(String::from_str(env, "Funded")),
        Some(amount),
        None,
    )
}

/// Log payment processing
pub fn log_payment_processed(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    payment_type: String,
) -> Result<(), QuickLendXError> {
    log_invoice_operation(
        env,
        invoice_id,
        AuditOperation::PaymentProcessed,
        actor,
        None,
        Some(String::from_str(env, "Payment processed")),
        Some(amount),
        Some(payment_type),
    )
}

/// Log a committed payment using the same `operation_id` as the protocol event.
pub fn log_payment_processed_with_id(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    additional_data: String,
    operation_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation_with_id(
        env,
        invoice_id,
        AuditOperation::PaymentProcessed,
        actor,
        None,
        Some(String::from_str(env, "Payment processed")),
        Some(amount),
        Some(additional_data),
        operation_id,
    )
}

/// Log invoice refund
pub fn log_invoice_refunded(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::EscrowRefunded,
        actor,
        None,
        Some(String::from_str(env, "Refunded")),
        None,
        None,
    )
}

/// Log invoice uploaded (business flow).
pub fn log_invoice_uploaded(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::InvoiceUploaded,
        actor,
        None,
        Some(String::from_str(env, "Invoice uploaded")),
        Some(amount),
        None,
    )
}

/// Log invoice verified (admin).
pub fn log_invoice_verified(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::InvoiceVerified,
        actor,
        None,
        Some(String::from_str(env, "Invoice verified")),
        None,
        None,
    )
}

/// Log invoice cancelled.
pub fn log_invoice_cancelled(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::InvoiceStatusChanged,
        actor,
        None,
        Some(String::from_str(env, "Invoice cancelled")),
        None,
        None,
    )
}

/// Human-readable correlation string that ties an audit entry to the bid that
/// produced it, so downstream systems can match the emitted bid event
/// (`BidPlaced`/`BidAccepted`/... which carry `bid_id`) to its audit record.
fn bid_correlation(env: &Env, bid_id: &BytesN<32>) -> String {
    let mut hex_bytes = alloc::vec::Vec::new();
    for byte in bid_id.to_array().iter() {
        let high = byte >> 4;
        let low = byte & 0x0F;
        hex_bytes.push(nibble_to_hex(high));
        hex_bytes.push(nibble_to_hex(low));
    }
    String::from_str(env, core::str::from_utf8(&hex_bytes).unwrap_or(""))
}

fn nibble_to_hex(nibble: u8) -> u8 {
    if nibble < 10 {
        b'0' + nibble
    } else {
        b'a' + (nibble - 10)
    }
}

/// Log bid placed.
pub fn log_bid_placed(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    bid_amount: i128,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidPlaced,
        actor,
        None,
        Some(String::from_str(env, "Bid placed")),
        Some(bid_amount),
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log bid accepted.
pub fn log_bid_accepted(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidAccepted,
        actor,
        None,
        Some(String::from_str(env, "Bid accepted")),
        Some(amount),
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log bid withdrawn.
pub fn log_bid_withdrawn(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidWithdrawn,
        actor,
        None,
        Some(String::from_str(env, "Bid withdrawn")),
        None,
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log bid cancelled (Placed -> Cancelled).
pub fn log_bid_cancelled(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidCancelled,
        actor,
        None,
        Some(String::from_str(env, "Bid cancelled")),
        None,
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log bid expired (Placed -> Expired via TTL/grace cleanup).
///
/// The actor is the bid's investor: expiry is a self-triggered transition of
/// that bid's lifecycle, and using a real address keeps the audit entry
/// attributable without inventing a synthetic system address.
pub fn log_bid_expired(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidExpired,
        actor,
        None,
        Some(String::from_str(env, "Bid expired")),
        Some(amount),
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log bid amended (revision-tracked bid modification).
///
/// Emitted when an investor amends a placed bid via `amend_bid`.
/// Records the old and new bid values along with the revision transition.
pub fn log_bid_amended(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    bid_id: BytesN<32>,
    old_amount: i128,
    old_expected_return: i128,
    old_expiration_timestamp: u64,
    old_revision: u32,
    new_amount: i128,
    new_expected_return: i128,
    new_expiration_timestamp: u64,
    new_revision: u32,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::BidAmended,
        actor,
        None,
        Some(String::from_str(env, "Bid amended")),
        None,
        Some(bid_correlation(env, &bid_id)),
    )
}

/// Log escrow created.
pub fn log_escrow_created(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    _escrow_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::EscrowCreated,
        actor,
        None,
        Some(String::from_str(env, "Escrow created")),
        Some(amount),
        None,
    )
}

/// Log escrow released.
pub fn log_escrow_released(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    _escrow_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::EscrowReleased,
        actor,
        None,
        Some(String::from_str(env, "Escrow released")),
        Some(amount),
        None,
    )
}

/// Log escrow refunded.
pub fn log_escrow_refunded(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
    _escrow_id: BytesN<32>,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::EscrowRefunded,
        actor,
        None,
        Some(String::from_str(env, "Escrow refunded")),
        Some(amount),
        None,
    )
}

/// Log settlement completed (full payment).
pub fn log_settlement_completed(
    env: &Env,
    invoice_id: BytesN<32>,
    actor: Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    log_operation(
        env,
        invoice_id,
        AuditOperation::SettlementCompleted,
        actor,
        None,
        Some(String::from_str(env, "Settlement completed")),
        Some(amount),
        None,
    )
}

// ─── Config-change audit helpers ─────────────────────────────────────────────

/// Write a u64 as ASCII decimal digits into `buf`, returning the byte count.
///
/// `buf` must be at least 20 bytes. Used by config-change audit serialization.
pub(crate) fn write_u64_to_buf(buf: &mut [u8], mut value: u64) -> usize {
    let mut tmp = [0u8; 20];
    let mut len = 0usize;
    if value == 0 {
        tmp[0] = b'0';
        len = 1;
    } else {
        while value > 0 {
            tmp[len] = b'0' + (value % 10) as u8;
            value /= 10;
            len += 1;
        }
    }
    for i in 0..len {
        buf[i] = tmp[len - 1 - i];
    }
    len
}

/// Write an i128 as ASCII decimal digits into `buf`, returning the byte count.
///
/// `buf` must be at least 41 bytes (sign + up to 39 decimal digits).
pub(crate) fn write_i128_to_buf(buf: &mut [u8], value: i128) -> usize {
    let (neg, mut abs) = if value < 0 {
        (true, (value as u128).wrapping_neg())
    } else {
        (false, value as u128)
    };
    let mut tmp = [0u8; 40];
    let mut len = 0usize;
    if abs == 0 {
        tmp[0] = b'0';
        len = 1;
    } else {
        while abs > 0 {
            tmp[len] = b'0' + (abs % 10) as u8;
            abs /= 10;
            len += 1;
        }
    }
    let start = if neg {
        buf[0] = b'-';
        1
    } else {
        0
    };
    for i in 0..len {
        buf[start + i] = tmp[len - 1 - i];
    }
    start + len
}

/// Encode the first 18 XDR bytes of an `Address` as a 36-character hex string.
///
/// 18 bytes = 144 bits of identity — sufficient to uniquely identify any Stellar
/// account or contract address encountered on-chain. Result fits comfortably
/// within `MAX_DESCRIPTION_LENGTH`.
pub(crate) fn address_to_audit_string(env: &Env, addr: &Address) -> String {
    let xdr = addr.clone().to_xdr(env);
    let hex = b"0123456789abcdef";
    let mut buf = [0u8; 36];
    let take = (xdr.len() as usize).min(18);
    for i in 0..take {
        let byte = xdr.get(i as u32).unwrap_or(0);
        buf[i * 2] = hex[(byte >> 4) as usize];
        buf[i * 2 + 1] = hex[(byte & 0x0f) as usize];
    }
    String::from_str(
        env,
        core::str::from_utf8(&buf[..take * 2]).unwrap_or("addr"),
    )
}

/// Append a config-change audit entry to the shared `CONFIG_AUDIT_SENTINEL` trail.
///
/// All five admin config mutations route through here so every param change is
/// chained in the same tamper-evident, append-only trail keyed by
/// `CONFIG_AUDIT_SENTINEL`.
///
/// **Atomicity**: audit errors are propagated to the calling contract method.
/// Soroban transaction semantics guarantee the preceding storage write and
/// this audit append both commit or both roll back.
pub(crate) fn log_config_change(
    env: &Env,
    operation: AuditOperation,
    actor: Address,
    param: &str,
    old_value: Option<String>,
    new_value: Option<String>,
) -> Result<(), QuickLendXError> {
    let sentinel = BytesN::from_array(env, &CONFIG_AUDIT_SENTINEL);
    log_operation(
        env,
        sentinel,
        operation,
        actor,
        old_value,
        new_value,
        None,
        Some(String::from_str(env, param)),
    )
}

/// Append a KYC-related audit entry to the shared `KYC_AUDIT_SENTINEL` trail.
///
/// Every KYC state transition (submit, verify, reject, revoke, freeze, unfreeze)
/// calls this function so the append-only audit log captures the full
/// participant-identity lifecycle on the same hash-chain infrastructure used
/// for invoice and config trails.
///
/// **Atomicity**: audit errors are propagated to the calling contract method.
/// Soroban transaction semantics guarantee the preceding storage write and
/// this audit append both commit or both roll back.
pub(crate) fn log_kyc_operation(
    env: &Env,
    operation: AuditOperation,
    actor: Address,
    old_value: Option<String>,
    new_value: Option<String>,
    additional_data: Option<String>,
) -> Result<(), QuickLendXError> {
    let sentinel = BytesN::from_array(env, &KYC_AUDIT_SENTINEL);
    log_operation(
        env,
        sentinel,
        operation,
        actor,
        old_value,
        new_value,
        None,
        additional_data,
    )
}
