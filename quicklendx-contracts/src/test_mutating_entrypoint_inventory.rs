//! Exhaustive inventory guard for public contract entrypoints.
//!
//! Every public method on QuickLendXContract must be classified as either a
//! state-mutating entrypoint or a read-only/query entrypoint. This fails when
//! a new public method is added without updating the inventory. Runtime event
//! and audit parity is covered by the existing domain-specific parity suites.

#![cfg(test)]

use std::collections::BTreeSet;

const CONTRACT_SOURCE: &str = include_str!("lib.rs");

const MUTATING_ENTRYPOINTS: &[&str] = &[
    "accept_bid",
    "accept_bid_and_fund",
    "accept_bid_and_fund_with_key",
    "add_currencies_batch",
    "add_currency",
    "add_invoice_tag",
    "approve_early_escrow_release",
    "archive_backup",
    "cancel_invoice",
    "cancel_upgrade",
    "cleanup_backups",
    "cleanup_expired_bids",
    "clear_currencies",
    "clear_invoice_metadata",
    "complete_invoice",
    "create_backup",
    "create_dispute",
    "create_vesting_schedule",
    "execute_upgrade",
    "expire_invoice",
    "freeze_invoice",
    "initialize_admin",
    "initialize_fee_system",
    "initialize_protocol_limits",
    "migration_plan",
    "migration_rollback",
    "migration_run_step",
    "pause",
    "place_bid",
    "process_partial_payment",
    "put_dispute_under_review",
    "refund_escrow",
    "refund_escrow_funds",
    "register_arbiter",
    "release_escrow",
    "release_escrow_funds",
    "release_vested_tokens",
    "release_vesting",
    "remove_currencies_batch",
    "remove_currency",
    "remove_invoice_tag",
    "resolve_dispute",
    "resolve_dispute_structured",
    "restore_backup",
    "schedule_upgrade",
    "set_admin",
    "set_backup_retention_policy",
    "set_currencies",
    "set_dispute_quorum",
    "set_invoice_lock",
    "settle_invoice",
    "store_invoice",
    "submit_investor_kyc",
    "submit_kyc_application",
    "transfer_admin",
    "unpause",
    "unregister_arbiter",
    "update_dispute_evidence",
    "update_invoice_category",
    "update_invoice_metadata",
    "update_invoice_status",
    "update_platform_fee_bps",
    "upload_invoice",
    "verify_business",
    "verify_investor",
    "verify_invoice",
    "withdraw_bid",
    "withdraw_investment",
];

const READ_ONLY_ENTRYPOINTS: &[&str] = &[
    "admin_get_escrow",
    "calc_investor_perf_metrics",
    "calculate_financial_metrics",
    "calculate_investor_analytics",
    "calculate_performance_metrics",
    "calculate_profit",
    "calculate_user_behavior_metrics",
    "export_analytics_snapshot",
    "generate_business_report",
    "generate_investor_report",
    "get_admin",
    "get_audit_entries_by_actor_paged",
    "get_audit_entries_by_operation_paged",
    "get_audit_entry",
    "get_audit_stats",
    "get_available_invoices",
    "get_backup_details",
    "get_backups",
    "get_best_bid",
    "get_bid",
    "get_bids_by_investor",
    "get_bids_by_status",
    "get_bids_for_invoice",
    "get_business_invoices",
    "get_business_invoices_paged",
    "get_business_report",
    "get_businesses_paged",
    "get_dispute_details",
    "get_dispute_quorum",
    "get_dispute_timeline",
    "get_dispute_timeline_paged",
    "get_disputes_by_status_paged",
    "get_escrow_details",
    "get_escrow_status",
    "get_investment",
    "get_investments_by_investor",
    "get_investor_active_exposure",
    "get_investor_analytics",
    "get_investor_available_capacity",
    "get_investor_investments_paged",
    "get_investor_performance",
    "get_investor_report",
    "get_investors_paged",
    "get_invoice",
    "get_invoice_audit_trail_paged",
    "get_invoice_count_by_status",
    "get_invoice_investment",
    "get_invoice_lock",
    "get_invoice_progress",
    "get_invoices_by_customer",
    "get_invoices_by_dispute_status",
    "get_invoices_by_status",
    "get_invoices_by_status_batch",
    "get_invoices_by_tax_id",
    "get_invoices_with_disputes",
    "get_invoices_with_disputes_paged",
    "get_migration_record",
    "get_payment_count",
    "get_payment_records",
    "get_payment_records_paged",
    "get_pending_upgrade",
    "get_performance_metrics",
    "get_platform_fee_config",
    "get_platform_metrics",
    "get_ranked_bids",
    "get_ranked_bids_paged",
    "get_releasable_vesting",
    "get_settlement_batch_size",
    "get_settlement_batch_size_max",
    "get_total_invoice_count",
    "get_user_behavior",
    "get_user_notifications",
    "get_user_notifications_paged",
    "get_vesting_releasable",
    "get_vesting_schedule",
    "get_vesting_summary",
    "get_vesting_vested",
    "get_whitelisted_currencies",
    "get_whitelisted_currencies_paged",
    "get_whitelisted_currency_offset",
    "invariant_self_check",
    "is_arbiter",
    "is_invoice_finalized",
    "is_paused",
    "list_arbiters",
    "migration_dry_run",
    "migration_status",
    "preview_cleanup_backups",
    "query_audit_logs",
    "query_audit_logs_paged",
    "validate_backup",
    "validate_funding_commitment",
];

fn brace_delta(line: &str) -> i32 {
    let mut delta = 0;
    let mut chars = line.chars().peekable();
    let mut in_string = false;
    let mut escaped = false;

    while let Some(ch) = chars.next() {
        if !in_string && ch == '/' && chars.peek() == Some(&'/') {
            break;
        }
        if ch == '"' && !escaped {
            in_string = !in_string;
        }
        if !in_string {
            match ch {
                '{' => delta += 1,
                '}' => delta -= 1,
                _ => {}
            }
        }
        escaped = ch == '\\' && !escaped;
        if ch != '\\' {
            escaped = false;
        }
    }

    delta
}

fn declared_public_entrypoints(source: &str) -> BTreeSet<String> {
    let contractimpl_start = source
        .find("#[contractimpl]")
        .expect("QuickLendXContract contractimpl attribute must exist");
    let impl_start = contractimpl_start
        + source[contractimpl_start..]
            .find("impl QuickLendXContract {")
            .expect("QuickLendXContract impl block must exist");

    let mut depth = 0;
    let mut entrypoints = BTreeSet::new();

    for line in source[impl_start..].lines() {
        if depth > 0 {
            if let Some(declaration) = line.trim().strip_prefix("pub fn ") {
                if let Some(name) = declaration.split('(').next() {
                    if !name.is_empty() {
                        entrypoints.insert(name.trim().to_string());
                    }
                }
            }
        }

        depth += brace_delta(line);
        if depth == 0 && !entrypoints.is_empty() {
            break;
        }
    }

    entrypoints
}

#[test]
fn every_public_entrypoint_is_classified_exactly_once() {
    let declared = declared_public_entrypoints(CONTRACT_SOURCE);
    let mut classified = BTreeSet::new();

    for name in MUTATING_ENTRYPOINTS
        .iter()
        .chain(READ_ONLY_ENTRYPOINTS.iter())
    {
        assert!(
            classified.insert((*name).to_string()),
            "contract entrypoint {name} is classified more than once",
            name = name
        );
    }

    let unclassified: Vec<_> = declared.difference(&classified).cloned().collect();
    let stale: Vec<_> = classified.difference(&declared).cloned().collect();

    assert!(
        unclassified.is_empty(),
        "new public contract entrypoints need an explicit mutating/read-only classification: {unclassified:?}",
        unclassified = unclassified
    );
    assert!(
        stale.is_empty(),
        "entrypoint inventory contains methods no longer exported by QuickLendXContract: {stale:?}",
        stale = stale
    );
}

#[test]
fn mutating_entrypoint_inventory_is_not_empty() {
    assert!(!MUTATING_ENTRYPOINTS.is_empty());
}
