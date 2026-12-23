use super::*;
use crate::audit::OpType;
use crate::events::*;
use crate::fees::FeeType;
use crate::observability::TransitionPhase;
use crate::types::{InvoiceCategory, InvoiceStatus};
use soroban_sdk::testutils::{Address as _, Events};
use soroban_sdk::{Address, BytesN, Env, Symbol, TryFromVal, Vec};

fn addr(env: &Env) -> Address {
    Address::generate(env)
}

fn id_b32(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0u8; 32])
}

fn txt(env: &Env) -> soroban_sdk::String {
    soroban_sdk::String::from_str(env, "x")
}

fn assert_latest_topic(env: &Env, expected_topic: &str, event_name: &str) {
    use soroban_sdk::xdr;

    let all = env.events().all();
    let events = all.events();
    let event = events
        .iter()
        .rev()
        .next()
        .unwrap_or_else(|| panic!("no event emitted for {}", event_name));
    let xdr::ContractEventBody::V0(body) = &event.body;
    let expected_sym = Symbol::new(env, expected_topic);
    let expected_xdr = xdr::ScVal::try_from_val(env, &expected_sym).expect("topic to ScVal");
    assert_eq!(
        body.topics.first(),
        Some(&expected_xdr),
        "first topic mismatch for {}: expected '{}'",
        event_name,
        expected_topic
    );
}

macro_rules! assert_event_topic {
    ($env:expr, $contract_id:expr, $ty:ident, $topic:expr, $value:expr) => {{
        $env.as_contract($contract_id, || {
            let event: $ty = $value;
            event.publish(&$env);
        });
        assert_latest_topic(&$env, $topic, stringify!($ty));
    }};
}

fn collect_contractevent_structs(source: &str) -> alloc::vec::Vec<alloc::string::String> {
    let mut structs = alloc::vec::Vec::new();
    let mut pending = false;
    for line in source.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("#[contractevent") {
            pending = true;
        } else if pending && trimmed.starts_with("pub struct ") {
            let after = &trimmed["pub struct ".len()..];
            let end = after
                .find(|c: char| c.is_whitespace() || c == '{' || c == '<' || c == '(')
                .unwrap_or(after.len());
            structs.push(alloc::string::String::from(&after[..end]));
            pending = false;
        }
    }
    structs
}

fn to_snake_case(name: &str) -> alloc::string::String {
    let mut out = alloc::string::String::new();
    for (index, ch) in name.chars().enumerate() {
        if ch.is_uppercase() {
            if index != 0 {
                out.push('_');
            }
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

fn to_upper(s: &str) -> alloc::string::String {
    let mut out = alloc::string::String::new();
    for ch in s.chars() {
        out.push(ch.to_ascii_uppercase());
    }
    out
}

#[test]
fn test_every_contractevent_topic_matches_constant() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());

    assert_event_topic!(env, &contract_id, InvoiceUploaded, TOPIC_INVOICE_UPLOADED, InvoiceUploaded { invoice_id: id_b32(&env), business: addr(&env), amount: 1, currency: addr(&env), due_date: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceVerified, TOPIC_INVOICE_VERIFIED, InvoiceVerified { invoice_id: id_b32(&env), business: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceCancelled, TOPIC_INVOICE_CANCELLED, InvoiceCancelled { invoice_id: id_b32(&env), business: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceSettled, TOPIC_INVOICE_SETTLED, InvoiceSettled { invoice_id: id_b32(&env), amount: 1, ledger: 1, business: addr(&env), investor: addr(&env), investor_return: 1, platform_fee: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceDefaulted, TOPIC_INVOICE_DEFAULTED, InvoiceDefaulted { invoice_id: id_b32(&env), business: addr(&env), investor: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceExpired, TOPIC_INVOICE_EXPIRED, InvoiceExpired { invoice_id: id_b32(&env), business: addr(&env), due_date: 1 });
    assert_event_topic!(env, &contract_id, PartialPayment, TOPIC_PARTIAL_PAYMENT, PartialPayment { invoice_id: id_b32(&env), business: addr(&env), payment_amount: 1, total_paid: 1, progress: 1, transaction_id: txt(&env) });
    assert_event_topic!(env, &contract_id, PaymentRecorded, TOPIC_PAYMENT_RECORDED, PaymentRecorded { invoice_id: id_b32(&env), payer: addr(&env), amount: 1, transaction_id: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, RepaymentAllocated, TOPIC_REPAYMENT_ALLOCATED, RepaymentAllocated { schema_version: 1, operation_id: id_b32(&env), phase: TransitionPhase::Committed, invoice_id: id_b32(&env), payer: addr(&env), applied_principal: 1, applied_investor_profit: 1, applied_platform_fee: 1, applied_late_penalty: 1, cumulative_principal: 1, cumulative_investor_profit: 1, cumulative_platform_fee: 1, cumulative_late_penalty: 1, total_paid: 1, total_due: 1, fee_bps: 1 });
    assert_event_topic!(env, &contract_id, InvoiceSettledFinal, TOPIC_INVOICE_SETTLED_FINAL, InvoiceSettledFinal { invoice_id: id_b32(&env), business: addr(&env), investor: addr(&env), total_paid: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceMetadataUpdated, TOPIC_INVOICE_METADATA_UPDATED, InvoiceMetadataUpdated { invoice_id: id_b32(&env), line_item_count: 1, total_value: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceMetadataCleared, TOPIC_INVOICE_METADATA_CLEARED, InvoiceMetadataCleared { invoice_id: id_b32(&env), business: addr(&env) });
    assert_event_topic!(env, &contract_id, InvoiceFunded, TOPIC_INVOICE_FUNDED, InvoiceFunded { invoice_id: id_b32(&env), investor: addr(&env), amount: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvoiceCategoryUpdated, TOPIC_INVOICE_CATEGORY_UPDATED, InvoiceCategoryUpdated { invoice_id: id_b32(&env), business: addr(&env), old_category: InvoiceCategory::Services, new_category: InvoiceCategory::Goods });
    assert_event_topic!(env, &contract_id, InvoiceTagAdded, TOPIC_INVOICE_TAG_ADDED, InvoiceTagAdded { invoice_id: id_b32(&env), business: addr(&env), tag: txt(&env) });
    assert_event_topic!(env, &contract_id, InvoiceTagRemoved, TOPIC_INVOICE_TAG_REMOVED, InvoiceTagRemoved { invoice_id: id_b32(&env), business: addr(&env), tag: txt(&env) });
    assert_event_topic!(env, &contract_id, InvoiceStatusUpdated, TOPIC_INVOICE_STATUS_UPDATED, InvoiceStatusUpdated { invoice_id: id_b32(&env), status: InvoiceStatus::Pending });
    assert_event_topic!(env, &contract_id, InvoiceFrozen, TOPIC_INVOICE_FROZEN, InvoiceFrozen { invoice_id: id_b32(&env), frozen_by: addr(&env), reason: txt(&env), freeze_appeal_channel: txt(&env), timestamp: 1 });

    assert_event_topic!(env, &contract_id, BidPlaced, TOPIC_BID_PLACED, BidPlaced { bid_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), bid_amount: 1, expected_return: 1, timestamp: 1, expiration_timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidAccepted, TOPIC_BID_ACCEPTED, BidAccepted { bid_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), business: addr(&env), bid_amount: 1, expected_return: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidWithdrawn, TOPIC_BID_WITHDRAWN, BidWithdrawn { bid_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), bid_amount: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidCancelled, TOPIC_BID_CANCELLED, BidCancelled { bid_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), bid_amount: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidExpired, TOPIC_BID_EXPIRED, BidExpired { bid_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), bid_amount: 1, expiration_timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidTtlUpdated, TOPIC_BID_TTL_UPDATED, BidTtlUpdated { old_days: 1, new_days: 1, admin: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, BidExpiryGraceUpdated, TOPIC_BID_EXPIRY_GRACE_UPDATED, BidExpiryGraceUpdated { old_seconds: 1, new_seconds: 1, admin: addr(&env), timestamp: 1 });

    assert_event_topic!(env, &contract_id, EscrowCreated, TOPIC_ESCROW_CREATED, EscrowCreated { escrow_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), business: addr(&env), amount: 1 });
    assert_event_topic!(env, &contract_id, EscrowReleased, TOPIC_ESCROW_RELEASED, EscrowReleased { escrow_id: id_b32(&env), invoice_id: id_b32(&env), business: addr(&env), amount: 1 });
    assert_event_topic!(env, &contract_id, EscrowRefunded, TOPIC_ESCROW_REFUNDED, EscrowRefunded { escrow_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), amount: 1 });
    assert_event_topic!(env, &contract_id, InvestmentWithdrawn, TOPIC_INVESTMENT_WITHDRAWN, InvestmentWithdrawn { investment_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), amount: 1 });

    assert_event_topic!(env, &contract_id, DisputeCreated, TOPIC_DISPUTE_CREATED, DisputeCreated { invoice_id: id_b32(&env), created_by: addr(&env), reason: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, DisputeUnderReview, TOPIC_DISPUTE_UNDER_REVIEW, DisputeUnderReview { invoice_id: id_b32(&env), reviewed_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, DisputeResolved, TOPIC_DISPUTE_RESOLVED, DisputeResolved { invoice_id: id_b32(&env), resolved_by: addr(&env), resolution: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, DisputeRejected, TOPIC_DISPUTE_REJECTED, DisputeRejected { invoice_id: id_b32(&env), rejected_by: addr(&env), reason: txt(&env), timestamp: 1 });

    assert_event_topic!(env, &contract_id, InsuranceAdded, TOPIC_INSURANCE_ADDED, InsuranceAdded { investment_id: id_b32(&env), invoice_id: id_b32(&env), investor: addr(&env), provider: addr(&env), coverage_percentage: 1, coverage_amount: 1, premium_amount: 1 });
    assert_event_topic!(env, &contract_id, InsurancePremiumCollected, TOPIC_INSURANCE_PREMIUM_COLLECTED, InsurancePremiumCollected { investment_id: id_b32(&env), provider: addr(&env), premium_amount: 1 });
    assert_event_topic!(env, &contract_id, InsuranceClaimed, TOPIC_INSURANCE_CLAIMED, InsuranceClaimed { investment_id: id_b32(&env), invoice_id: id_b32(&env), provider: addr(&env), coverage_amount: 1 });
    assert_event_topic!(env, &contract_id, PlatformFeeUpdated, TOPIC_PLATFORM_FEE_UPDATED, PlatformFeeUpdated { fee_bps: 1, updated_at: 1, updated_by: addr(&env) });
    assert_event_topic!(env, &contract_id, FeeStructureUpdated, TOPIC_FEE_STRUCTURE_UPDATED, FeeStructureUpdated { fee_type: FeeType::Platform, old_fee_bps: 1, new_fee_bps: 1, updated_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, PlatformFeeRouted, TOPIC_PLATFORM_FEE_ROUTED, PlatformFeeRouted { invoice_id: id_b32(&env), recipient: addr(&env), fee_amount: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, PlatformFeeConfigUpdated, TOPIC_PLATFORM_FEE_CONFIG_UPDATED, PlatformFeeConfigUpdated { old_fee_bps: 1, new_fee_bps: 1, updated_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, TreasuryConfigured, TOPIC_TREASURY_CONFIGURED, TreasuryConfigured { treasury_address: addr(&env), configured_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, TreasuryRotationInitiated, TOPIC_TREASURY_ROTATION_INITIATED, TreasuryRotationInitiated { new_address: addr(&env), initiated_by: addr(&env), confirmation_deadline: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, TreasuryRotationConfirmed, TOPIC_TREASURY_ROTATION_CONFIRMED, TreasuryRotationConfirmed { old_address: addr(&env), new_address: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, ProfitFeeBreakdown, TOPIC_PROFIT_FEE_BREAKDOWN, ProfitFeeBreakdown { invoice_id: id_b32(&env), investment_amount: 1, payment_amount: 1, gross_profit: 1, platform_fee: 1, investor_return: 1, fee_bps_applied: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, RevenueDistributed, TOPIC_REVENUE_DISTRIBUTED, RevenueDistributed { period: 1, treasury_amount: 1, developer_amount: 1, platform_amount: 1 });

    assert_event_topic!(env, &contract_id, InvestorVerified, TOPIC_INVESTOR_VERIFIED, InvestorVerified { investor: addr(&env), investment_limit: 1, verified_at: 1, verified_by: addr(&env), tier: 1, risk_level: 1, risk_score: 1 });
    assert_event_topic!(env, &contract_id, KycSubmitted, TOPIC_KYC_SUBMITTED, KycSubmitted { subject: addr(&env), is_resubmit: false, timestamp: 1 });
    assert_event_topic!(env, &contract_id, KycVerified, TOPIC_KYC_VERIFIED, KycVerified { subject: addr(&env), admin: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, KycRejected, TOPIC_KYC_REJECTED, KycRejected { subject: addr(&env), admin: addr(&env), reason: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, KycRevoked, TOPIC_KYC_REVOKED, KycRevoked { investor: addr(&env), admin: addr(&env), reason: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvestorFrozen, TOPIC_INVESTOR_FROZEN, InvestorFrozen { investor: addr(&env), admin: addr(&env), reason: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, InvestorUnfrozen, TOPIC_INVESTOR_UNFROZEN, InvestorUnfrozen { investor: addr(&env), admin: addr(&env), timestamp: 1 });

    assert_event_topic!(env, &contract_id, AuditValidation, TOPIC_AUDIT_VALIDATION, AuditValidation { invoice_id: id_b32(&env), is_valid: true, timestamp: 1 });
    assert_event_topic!(env, &contract_id, AuditQuery, TOPIC_AUDIT_QUERY, AuditQuery { query_type: OpType::InvoiceCreated, result_count: 1 });
    assert_event_topic!(env, &contract_id, TtlExtended, TOPIC_TTL_EXTENDED, TtlExtended { kind: txt(&env), count: 1 });
    assert_event_topic!(env, &contract_id, AdminInitialized, TOPIC_ADMIN_INITIALIZED, AdminInitialized { admin: addr(&env) });
    assert_event_topic!(env, &contract_id, ProtocolInitialized, TOPIC_PROTOCOL_INITIALIZED, ProtocolInitialized { admin: addr(&env), treasury: addr(&env), fee_bps: 1, min_invoice_amount: 1, max_due_date_days: 1, grace_period_seconds: 1, backfill_max_batch_size: 1, corridors: Vec::new(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, ScanItemFailed, TOPIC_SCAN_ITEM_FAILED, ScanItemFailed { invoice_id: id_b32(&env), error_code: 1 });
    assert_event_topic!(env, &contract_id, Paused, TOPIC_PAUSED, Paused { admin: addr(&env) });
    assert_event_topic!(env, &contract_id, Unpaused, TOPIC_UNPAUSED, Unpaused { admin: addr(&env) });
    assert_event_topic!(env, &contract_id, EmergencyWithdrawalInitiated, TOPIC_EMERGENCY_WITHDRAWAL_INITIATED, EmergencyWithdrawalInitiated { token: addr(&env), amount: 1, target: addr(&env), unlock_at: 1, admin: addr(&env) });
    assert_event_topic!(env, &contract_id, EmergencyWithdrawalExecuted, TOPIC_EMERGENCY_WITHDRAWAL_EXECUTED, EmergencyWithdrawalExecuted { token: addr(&env), amount: 1, target: addr(&env), admin: addr(&env) });
    assert_event_topic!(env, &contract_id, EmergencyWithdrawalCancelled, TOPIC_EMERGENCY_WITHDRAWAL_CANCELLED, EmergencyWithdrawalCancelled { token: addr(&env), amount: 1, target: addr(&env), admin: addr(&env) });
    assert_event_topic!(env, &contract_id, AdminSet, TOPIC_ADMIN_SET, AdminSet { admin: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, IncidentModeEntered, TOPIC_INCIDENT_MODE_ENTERED, IncidentModeEntered { admin: addr(&env), reason: txt(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, IncidentModeExited, TOPIC_INCIDENT_MODE_EXITED, IncidentModeExited { admin: addr(&env), timestamp: 1 });

    assert_event_topic!(env, &contract_id, BackupCreated, TOPIC_BACKUP_CREATED, BackupCreated { backup_id: id_b32(&env), invoice_count: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BackupRestored, TOPIC_BACKUP_RESTORED, BackupRestored { backup_id: id_b32(&env), invoice_count: 1, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BackupValidated, TOPIC_BACKUP_VALIDATED, BackupValidated { backup_id: id_b32(&env), success: true, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BackupArchived, TOPIC_BACKUP_ARCHIVED, BackupArchived { backup_id: id_b32(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, RetentionPolicyUpdated, TOPIC_RETENTION_POLICY_UPDATED, RetentionPolicyUpdated { max_backups: 1, max_age_seconds: 1, auto_cleanup_enabled: true, timestamp: 1 });
    assert_event_topic!(env, &contract_id, BackupsCleaned, TOPIC_BACKUPS_CLEANED, BackupsCleaned { removed_count: 1, timestamp: 1 });

    assert_event_topic!(env, &contract_id, SchemaVersionSet, TOPIC_SCHEMA_VERSION_SET, SchemaVersionSet { schema_version: 1, set_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, MigrationStarted, TOPIC_MIGRATION_STARTED, MigrationStarted { schema_from: 1, schema_to: 2, initiated_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, MigrationCompleted, TOPIC_MIGRATION_COMPLETED, MigrationCompleted { schema_from: 1, schema_to: 2, records_migrated: 1, completed_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, MigrationRolledBack, TOPIC_MIGRATION_ROLLED_BACK, MigrationRolledBack { schema_from: 1, schema_to: 2, rolled_back_by: addr(&env), timestamp: 1 });
    assert_event_topic!(env, &contract_id, MigrationFailed, TOPIC_MIGRATION_FAILED, MigrationFailed { schema_from: 1, schema_to: 2, records_migrated: 1, next_offset: 1, reason: txt(&env), timestamp: 1 });
}

#[test]
fn test_every_contractevent_struct_has_topic_constant_and_no_duplicates() {
    const EVENT_SOURCES: [&str; 9] = [
        include_str!("events/admin.rs"),
        include_str!("events/backup.rs"),
        include_str!("events/bid.rs"),
        include_str!("events/dispute.rs"),
        include_str!("events/escrow.rs"),
        include_str!("events/fees.rs"),
        include_str!("events/invoice.rs"),
        include_str!("events/kyc.rs"),
        include_str!("events/migration.rs"),
    ];
    let topics_source = include_str!("events/topics.rs");

    let mut structs = alloc::vec::Vec::new();
    for source in EVENT_SOURCES {
        for name in collect_contractevent_structs(source) {
            structs.push(name);
        }
    }
    assert!(
        !structs.is_empty(),
        "source scan found no #[contractevent] structs"
    );

    for name in &structs {
        let snake = to_snake_case(name);
        let expected = alloc::format!(
            "pub const TOPIC_{}: &str = \"{}\";",
            to_upper(&snake),
            snake
        );
        assert!(
            topics_source.contains(expected.as_str()),
            "missing topic constant for {}: expected {:?}",
            name,
            expected
        );
    }

    let mut seen: alloc::vec::Vec<(
        alloc::string::String,
        alloc::string::String,
    )> = alloc::vec::Vec::new();
    for line in topics_source.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("pub const TOPIC_") {
            let name_end = rest.find(':').expect("topic constant must contain ':'");
            let name = alloc::format!("TOPIC_{}", &rest[..name_end]);
            let value_start = trimmed.find('"').expect("topic constant must have a value") + 1;
            let value_end = trimmed[value_start..]
                .find('"')
                .expect("topic constant value must be closed")
                + value_start;
            let value = &trimmed[value_start..value_end];
            for (existing_name, existing_value) in seen.iter() {
                assert!(
                    existing_value.as_str() != value,
                    "duplicate topic string '{}' used by {} and {}",
                    value,
                    existing_name,
                    name
                );
            }
            seen.push((
                name,
                alloc::string::String::from(value),
            ));
        }
    }
    assert!(!seen.is_empty(), "no topic constants found in topics.rs");
}
