#![no_std]
// Generated contract client methods mirror fixed public signatures.
#![allow(clippy::too_many_arguments)]

extern crate alloc;

// ============================================================================
// Module declarations
// ============================================================================

pub mod admin;
pub mod arbiter;
pub mod audit;
pub mod backpressure;
pub mod backup;
pub mod backup_v1;
#[cfg(any(test, feature = "testutils"))]
pub mod bench;
pub mod bid;
pub mod credit_line;
pub mod currency;
pub mod debtor;
pub mod defaults;
pub mod dispute;
pub mod dispute_timeline;
pub mod emergency;
pub mod errors;
pub mod escrow;
pub mod events;
pub mod fees;
pub mod freshness;
pub mod governance;
pub mod health;
pub mod idempotency;
pub mod incident;
pub mod init;
pub mod invariants;
pub mod investment;
pub mod investment_transfer;
pub mod investment_queries;
pub mod invoice;
pub mod invoice_amount;
pub mod invoice_search;
pub mod kyc_policy;
pub mod maintenance;
pub mod migration;
pub mod monitor;
pub mod multisig;
pub mod notifications;
pub mod observability;
pub mod operational_limits;
pub mod pagination;
pub mod panic_handler;
pub mod pause;
pub mod payment_token_policy;
pub mod payments;
pub mod profits;
pub mod protocol_limits;
pub mod recovery;
pub mod reentrancy;
pub mod regulatory;
pub mod resolution_policy;
pub mod settlement;
pub mod storage;
pub mod types;
pub mod upgrade;
pub mod verification;
pub mod vesting;

// diagnostics is feature-gated
#[cfg(feature = "diagnostics")]
pub mod diagnostics;

pub mod address_summary;
pub mod analytics;

/// Shared test utilities accessible from integration tests.
/// Must never be used by contract code.
#[cfg(any(test, feature = "testutils"))]
pub mod test_utils;

// ============================================================================
// Test modules
// ============================================================================
//
// All `src/test_*.rs` modules are declared in `src/tests/mod.rs` so this
// file stays small and stable across PRs. Run
// `scripts/check-test-modules.sh` to find test files without a declaration.

#[cfg(test)]
mod test;

#[cfg(test)]
mod test_fee_admin_auth;
#[cfg(test)]
mod test_platform_fee_ownership;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
mod test_address_summary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_accept_bid_instruction_budget;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_accept_bid_race;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_admin;
#[cfg(test)]
mod test_rating_auth;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_accept_bid_instruction_budget;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_accept_bid_race;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_admin;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_admin_events_audit_parity;
#[cfg(test)]
mod test_admin_handover;
#[cfg(test)]
mod test_admin_simple;
#[cfg(test)]
mod test_admin_standalone;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_admin_two_step;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_analytics_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_audit;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_audit_config;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_audit_stats_regression;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_authorization;
#[cfg(all(test, feature = "legacy-tests"))]
#[cfg(test)]
mod test_entrypoint_auth_matrix;
#[cfg(test)]
mod test_auto_resolution_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backfill_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backpressure_shedding;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backup;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backup_restore_reindex;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backup_retention_enforcement;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_backup_safety;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_acceptance_replay;
#[cfg(test)]
mod test_bid_active_counts_history;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_atomic_rollback;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_audit_parity;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_cancel_accept_race;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_capacity_stress;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_capacity_stress;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_capacity_stress;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_compare_order_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_concurrency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_exclusivity;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_expiry_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_expiry_grace;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
mod test_bid_match_helper;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
mod test_bid_ranking;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking_determinism;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_match_helper;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking_determinism;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_match_helper;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking_determinism;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ranking_tiebreaker;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_state_matrix;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
mod test_bid_transition_matrix;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_transition_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_transition_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_transition_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_transition_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_ttl;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_bid_validation;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_business_freeze_reason;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_business_invoices_paged_ordering;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_business_kyc;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_cancel_invoice_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_cancel_refund;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_cannot_withdraw_more_than_deposited;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_category_breakdown;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_cleanup_pagination;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_clock_rollover;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_compute_yield_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_concurrent_default_overlap;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_config_bounds_matrix;
#[cfg(test)]
mod test_cross_fee_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_cross_module_consistency;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_currency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_currency_batch;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_currency_match_funding;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_currency_precision;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_default;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_default_finality;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_default_finality_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_default_grace_boundary;
#[cfg(all(test, feature = "diagnostics"))]
mod test_diagnostics;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_event_invariant;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_evidence_identity;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_history_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_refund_flow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_settlement;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_state_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_time_limit;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dispute_timeline_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_due_date_boundaries;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_due_date_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_dust_transfer;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_early_payment_discount_bps;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_emergency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_emergency_escrow_protection;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_emergency_withdraw;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_emergency_withdraw_props;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_error_code_stability;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_errors;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_early_release;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
mod test_escrow_entrypoints;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_event_completeness;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_expiry_extend;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_invariant_model;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_mutual_exclusion;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_refund;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_refund_after_expiry;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_refund_hardened;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_settle_refund_race;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_state_machine;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_time_limit;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
mod test_escrow_uniqueness;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_uniqueness;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_uniqueness;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_uniqueness;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_escrow_uniqueness;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_events;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_evidence_hash_format;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_evidence_kind_guard_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_evidence_size_cap;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_expired_bids_cleanup;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_expired_escrow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fee_analytics_boundaries;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fee_recipient_rotation_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fees;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fees_extended;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
mod test_footprint_limits;
#[cfg(test)]
mod test_freeze_appeal_channel;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_appeal_channel;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_appeal_channel;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_appeal_channel;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_appeal_channel;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_event;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_freeze_guard_writes;
#[cfg(test)]
mod test_freshness;
#[cfg(test)]
mod test_freshness_bounds;
#[cfg(test)]
mod test_freshness_lag;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_funding_events_audit_parity;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_accept_bid_and_fund;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_accounting;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_cancelled_noop;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_currency_whitelist;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_default_boundaries;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_default_counter;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_default_flow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_distribute_revenue;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_invoice_metadata;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_invoice_search;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_partial_payment;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_settlement_currency_whitelist;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_fuzz_tier_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_governance;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_health_status;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_id_collision_cross_domain;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_id_stability;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_idempotency;
#[cfg(test)]
mod test_incident;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init;
#[cfg(test)]
mod test_contract_init_admin;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_incident;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_incident;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_incident;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init_debug;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_init_invariants;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_input_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_insurance;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_insurance_claim_payout;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_insurance_optin_lifecycle;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_insurance_premium_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_insurance_stacking;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invariant_self_check;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invariants;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_active_guard;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_lifecycle;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_queries;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_state_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_terminal_states;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_transitions;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investment_withdrawal;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investor_bid_limit;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investor_exposure_caps;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investor_freeze_reason;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investor_kyc;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_investor_rating_recompute;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_amount_precision;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_batch_cancel;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_id_collision;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_id_collision_regression;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_lifecycle_invariants;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_metadata;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_normalization;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_search;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_search_ranking;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_invoice_state_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_kyc_lifecycle_enforcement;
#[cfg(test)]
mod test_kyc_policy;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_ledger_timestamp_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_lifecycle;
#[cfg(test)]
mod test_lifecycle_model;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_limit;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_line_item_consistency;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_lock_time_limit;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_lock_time_limit_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_maintenance;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_maintenance_write_matrix;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_max_invoice_tags_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_max_invoices_per_business;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_min_invoice_amount;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_min_partial_fill_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_multisig;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_notification_status_matrix;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_notifications;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_operational_limits;
#[cfg(test)]
mod test_overdue_expiration;
#[cfg(test)]
mod test_overflow;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overflow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overflow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overdue_expiration;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pagination_cursors;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
mod test_panic_handler;
#[cfg(test)]
mod test_partial_payments;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overflow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overdue_expiration;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pagination_cursors;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_panic_handler;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overflow;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_overdue_expiration;
#[cfg(test)]
mod test_overdue_scan_resilience;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pagination_cursors;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_panic_handler;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pause;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pause_reads_available;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pause_reason;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pause_reason_cap;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_pause_toggle_symmetry;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_payments;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_payments_auth;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_payments_repayment;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_payments_repayment_limits;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_per_investor_position_cap;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_platform_metrics_reconciliation;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_profit_fee;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_profit_fee_formula;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_profits_props;
#[cfg(test)]
mod test_protocol_health;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_protocol_limits;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_protocol_limits_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_prune_terminal_invoices;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_queries;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_rating_override;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_ratings_snapshot;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_rebuild_indexes;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_recipient_history;
#[cfg(test)]
mod test_reentrancy;
#[cfg(test)]
mod test_reentrancy_fault_injection;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_refund;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_regulatory;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_regulatory_gate;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_repayment_events_audit_parity;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_replay_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_require_business_active;
#[cfg(test)]
mod test_resolution_policy_enforcement;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_require_valid_business_kyc_tier;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_require_valid_invoice_category;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_resource_rate_limits;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_revenue_split;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_risk_tier;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_seed;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_self_call_rejection;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settle_during_dispute;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_accounting_identity;
#[cfg(all(test, feature = "fuzz-tests"))]
mod test_settlement_conservation_props;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_atomic_rollback;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_auto_release;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_capacity_stress;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_currency_whitelist;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_dispute_interaction;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_settlement_history_reconstruction;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_snapshot;
#[cfg(test)]
#[allow(
    clippy::disallowed_methods,
    reason = "Test assertions report unexpected Result errors; production linting remains enabled."
)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_storage;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
mod test_storage_tier_migration;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_storage;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_storage;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_storage_key_layout;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_storage_migration_compat;
#[cfg(test)]
mod test_storage_ttl;
#[cfg(test)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_store_invoice_auth;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_store_invoices_batch;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_string_limits;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_tier_boundary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_treasury_rotation;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_treasury_rotation_deadline;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_treasury_split_overflow_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_twa_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_types;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_upgrade_guard;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_verification_matrix;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_verify_bid_match;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_vesting;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_vesting_cliff_final;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_vesting_summary;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_view_only;
#[cfg(test)]
#[allow(clippy::disallowed_macros)]
#[cfg(all(test, feature = "legacy-tests"))]
mod test_volume_tier_props;
#[cfg(all(test, feature = "legacy-tests"))]
mod test_withdraw_bid_matrix;
mod tests;

// ============================================================================
// Contract-level macros (re-exported from diagnostics)
// ============================================================================

#[cfg(not(feature = "diagnostics"))]
#[macro_export]
macro_rules! qlx_log {
    ($env:expr, $domain:literal, $msg:literal) => {
        soroban_sdk::log!($env, "[{}] {}", $domain, $msg)
    };
    ($env:expr, $domain:literal, $msg:literal, $($arg:tt)*) => {{
        let rendered = ::alloc::format!($msg, $($arg)*);
        soroban_sdk::log!($env, "[{}] {}", $domain, rendered)
    }};
}

#[cfg(not(feature = "diagnostics"))]
#[macro_export]
macro_rules! assert_view_only {
    ($env:expr) => {{
        // no-op: view-only enforcement is handled in StorageManager::is_view_only
    }};
}

// ============================================================================
// Protocol-wide constants
// ============================================================================

/// Hard upper bound on paginated query results.
pub const MAX_QUERY_LIMIT: u32 = 50;

// ============================================================================
// Contract definition
// ============================================================================

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, String, Vec};

use crate::admin::AdminStorage;
use crate::arbiter::ArbiterStorage;
use crate::errors::QuickLendXError;
use crate::pause::PauseControl;
use crate::protocol_limits::{
    check_and_record_mutation, require_description_bound, require_line_items_bound,
    require_status_batch_bound, require_tags_bound,
};
use crate::reentrancy::with_payment_guard;
use crate::storage::InvoiceStorage;
use crate::types::{
    Dispute, DisputeResolution, DisputeStatus, Investment, InvoiceCategory, InvoiceLock,
    InvoiceInput, InvoiceMetadata, InvoiceStatus, BusinessFreezeReason,
};

/// Load an invoice for a state-changing call made by its owning business.
///
/// Existence, ownership and the owner's signature are verified first and the
/// mutation quota is charged last, so unauthorised calls fail fast. This
/// helper calls `require_auth` for `business`; callers must not authenticate
/// the same address again within the same invocation (Soroban rejects a
/// duplicate `require_auth`). Frozen invoices reject writes (with
/// `InvoiceLockExpired` once the lock outlives the lock-time limit).
fn load_invoice_for_owner_write(
    env: &Env,
    business: &Address,
    invoice_id: &BytesN<32>,
) -> Result<crate::types::Invoice, QuickLendXError> {
    PauseControl::require_not_paused(env)?;
    let invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    crate::invoice::require_matching_business_invoice_ownership(env, business, &invoice)?;
    business.require_auth();
    if InvoiceStorage::is_frozen(env, invoice_id) {
        InvoiceStorage::require_lock_within_time_limit(env, invoice_id)?;
        return Err(QuickLendXError::InvoiceFrozen);
    }
    check_and_record_mutation(env, business)?;
    Ok(invoice)
}


#[contract]
pub struct QuickLendXContract;

#[contractimpl]
impl QuickLendXContract {
    // =========================================================================
    // Admin / Initialization
    // =========================================================================

    /// One-time admin initialization or legacy single-arg set (for test
    /// compatibility). When called with a single address argument:
    /// - If admin is not yet initialized, initializes it.
    /// - If already initialized, requires the current admin to authorize a
    ///   transfer to `admin` (two-arg form uses `set_admin_transfer`).
    pub fn set_admin(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        AdminStorage::set_admin_legacy(&env, &admin)
    }

    pub fn get_admin(env: Env) -> Result<Address, QuickLendXError> {
        AdminStorage::get_admin(&env).ok_or(QuickLendXError::StorageKeyNotFound)
    }

    /// Initialize the contract admin exactly once.
    ///
    /// # Authorization
    /// Requires the `admin` argument to authorize the call.
    pub fn initialize_admin(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        AdminStorage::initialize(&env, &admin)?;
        crate::storage::InvariantIndex::set_ready(&env, true);
        Ok(())
    }

    /// Transfer the admin role from the current admin to `new_admin`.
    ///
    /// # Authorization
    /// Requires the current admin (read from storage) to authorize the call.
    pub fn transfer_admin(env: Env, new_admin: Address) -> Result<(), QuickLendXError> {
        let current = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        AdminStorage::transfer_admin(&env, &current, &new_admin)
    }

    pub fn initialize_fee_system(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        crate::fees::FeeManager::initialize(&env, &admin)
    }

    pub fn update_platform_fee_bps(env: Env, fee_bps: u32) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        crate::fees::FeeManager::update_platform_fee(&env, &admin, fee_bps)
    }

    pub fn get_platform_fee_config(
        env: Env,
    ) -> Result<crate::types::PlatformFeeConfig, QuickLendXError> {
        crate::fees::FeeManager::get_platform_fee_config(&env)
    }

    pub fn calculate_profit(
        env: Env,
        investment_amount: i128,
        payment_amount: i128,
    ) -> (i128, i128) {
        crate::profits::calculate_profit(&env, investment_amount, payment_amount)
    }

    pub fn invariant_self_check(
        env: Env,
        admin: Address,
    ) -> Result<crate::invariants::InvariantReport, QuickLendXError> {
        crate::invariants::invariant_self_check(&env, &admin)
    }

    pub fn audit_storage_integrity(
        env: Env,
        admin: Address,
        domain: crate::storage::AuditDomain,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::storage::IntegrityAuditPage, QuickLendXError> {
        crate::admin::AdminStorage::require_admin_auth(&env, &admin)?;
        crate::storage::StorageIntegrityAudit::audit_page(
            &env,
            domain,
            cursor,
            limit,
        )
    }

    pub fn invariant_check_page(
        env: Env,
        admin: Address,
        check: crate::invariants::InvariantId,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::invariants::InvariantPage, QuickLendXError> {
        crate::invariants::invariant_check_page(&env, &admin, check, cursor, limit)
    }

    pub fn backfill_invariant_indexes(
        env: Env,
        admin: Address,
        invoice_ids: Vec<BytesN<32>>,
        investment_ids: Vec<BytesN<32>>,
        currencies: Vec<Address>,
        expected_invoice_count: u32,
        expected_investment_count: u32,
        expected_currency_count: u32,
        complete: bool,
    ) -> Result<(), QuickLendXError> {
        crate::invariants::backfill_invariant_indexes(
            &env,
            &admin,
            &invoice_ids,
            &investment_ids,
            &currencies,
            expected_invoice_count,
            expected_investment_count,
            expected_currency_count,
            complete,
        )
    }

    pub fn initialize_protocol_limits(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        crate::protocol_limits::ProtocolLimitsContract::initialize(env, admin)
    }

    /// Admin-only: add a token address to the currency whitelist.
    ///
    /// An empty whitelist accepts every currency; once a currency is added the
    /// list becomes restrictive. See [`crate::currency::CurrencyWhitelist`].
    pub fn add_currency(
        env: Env,
        admin: Address,
        currency: Address,
    ) -> Result<(), QuickLendXError> {
        crate::currency::CurrencyWhitelist::add_currency(&env, &admin, &currency)
    }

    pub fn pause(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::set_paused(&env, &admin, true)
    }

    pub fn unpause(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::set_paused(&env, &admin, false)
    }

    pub fn is_paused(env: Env) -> bool {
        PauseControl::is_paused(&env)
    }

    pub fn initiate_emergency_withdraw(
        env: Env,
        admin: Address,
        token: Address,
        amount: i128,
        target: Address,
    ) -> Result<(), QuickLendXError> {
        crate::emergency::EmergencyWithdraw::initiate(&env, &admin, token, amount, target)
    }

    pub fn execute_emergency_withdraw(
        env: Env,
        admin: Address,
    ) -> Result<(), QuickLendXError> {
        crate::emergency::EmergencyWithdraw::execute(&env, &admin)
    }

    pub fn cancel_emergency_withdraw(
        env: Env,
        admin: Address,
    ) -> Result<(), QuickLendXError> {
        crate::emergency::EmergencyWithdraw::cancel(&env, &admin)
    }

    pub fn get_pending_emergency_withdraw(
        env: Env,
    ) -> Option<crate::emergency::PendingEmergencyWithdrawal> {
        crate::emergency::EmergencyWithdraw::get_pending(&env)
    }

    pub fn can_execute_emergency_withdraw(env: Env) -> Option<bool> {
        crate::emergency::EmergencyWithdraw::can_execute(&env)
    }

    pub fn time_until_unlock(env: Env) -> Option<u64> {
        crate::emergency::EmergencyWithdraw::time_until_unlock(&env)
    }

    pub fn time_until_expiration(env: Env) -> Option<u64> {
        crate::emergency::EmergencyWithdraw::time_until_expiration(&env)
    }

    pub fn can_exec_emergency(env: Env) -> bool {
        crate::emergency::EmergencyWithdraw::can_execute(&env).unwrap_or(false)
    }

    pub fn emg_time_until_unlock(env: Env) -> u64 {
        crate::emergency::EmergencyWithdraw::time_until_unlock(&env).unwrap_or(0)
    }

    pub fn emg_time_until_expire(env: Env) -> u64 {
        crate::emergency::EmergencyWithdraw::time_until_expiration(&env).unwrap_or(0)
    }

    pub fn repair_held_escrow_reserve(
        env: Env,
        admin: Address,
        currency: Address,
        offset: u32,
        limit: u32,
    ) -> Result<crate::types::RebuildReport, QuickLendXError> {
        admin.require_auth();
        AdminStorage::require_admin(&env, &admin)?;
        crate::payments::EscrowStorage::repair_held_reserve_page(
            &env, &currency, offset, limit,
        )
    }

    /// Schedule a WASM upgrade. Only the current admin may schedule it.
    pub fn schedule_upgrade(
        env: Env,
        admin: Address,
        wasm_hash: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::schedule_upgrade(&env, &admin, &wasm_hash)
    }

    /// Cancel a scheduled WASM upgrade and restore the previous pause state.
    pub fn cancel_upgrade(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::cancel_upgrade(&env, &admin)
    }

    /// Execute a scheduled WASM upgrade after its timelock has elapsed.
    pub fn execute_upgrade(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::execute_upgrade(&env, &admin)
    }

    /// Read the pending upgrade hash and its scheduling timestamp.
    pub fn get_pending_upgrade(env: Env) -> Option<(BytesN<32>, u64)> {
        crate::upgrade::UpgradeControl::get_pending_upgrade(&env)
    }

    // =========================================================================
    // Protocol Health
    // =========================================================================

    /// Return a read-only, pause-exempt snapshot of the protocol's current health.
    pub fn get_protocol_health(env: Env) -> crate::health::ProtocolHealth {
        crate::health::ProtocolHealth::new(&env)
    }

    // =========================================================================
    // KYC / Verification
    // =========================================================================

    pub fn submit_kyc_application(
        env: Env,
        business: Address,
        kyc_data: String,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        check_and_record_mutation(&env, &business)?;
        crate::verification::submit_kyc_application(&env, &business, kyc_data)
    }

    pub fn verify_business(
        env: Env,
        admin: Address,
        business: Address,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        crate::verification::verify_business(&env, &admin, &business)
    }

    pub fn reject_business(
        env: Env,
        admin: Address,
        business: Address,
        reason: String,
    ) -> Result<(), QuickLendXError> {
        crate::verification::reject_business(&env, &admin, &business, reason)
    }

    pub fn submit_investor_kyc(
        env: Env,
        investor: Address,
        kyc_data: String,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        check_and_record_mutation(&env, &investor)?;
        crate::verification::submit_investor_kyc(&env, &investor, kyc_data)
    }

    /// Verify investor with investment limit. Admin is read from storage
    /// (matches test usage: `client.verify_investor(investor, limit)`).
    pub fn verify_investor(env: Env, investor: Address, limit: i128) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        crate::verification::verify_investor(&env, &admin, &investor, limit)?;
        Ok(())
    }

    pub fn reject_investor(
        env: Env,
        investor: Address,
        reason: String,
    ) -> Result<(), QuickLendXError> {
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        crate::verification::reject_investor(&env, &admin, &investor, reason)
    }

    pub fn revoke_investor_kyc(
        env: Env,
        investor: Address,
        reason: String,
    ) -> Result<(), QuickLendXError> {
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        crate::verification::revoke_investor_kyc(&env, &admin, &investor, reason)
    }

    pub fn get_investor_verification(
        env: Env,
        investor: Address,
    ) -> Option<crate::verification::InvestorVerification> {
        crate::verification::get_investor_verification(&env, &investor)
    }

    pub fn get_verified_businesses(env: Env) -> Vec<Address> {
        crate::verification::BusinessVerificationStorage::get_verified_businesses(&env)
    }

    pub fn get_pending_businesses(env: Env) -> Vec<Address> {
        crate::verification::BusinessVerificationStorage::get_pending_businesses(&env)
    }

    pub fn get_rejected_businesses(env: Env) -> Vec<Address> {
        crate::verification::BusinessVerificationStorage::get_rejected_businesses(&env)
    }

    pub fn get_verified_investors(env: Env) -> Vec<Address> {
        crate::verification::InvestorVerificationStorage::get_verified_investors(&env)
    }

    pub fn get_pending_investors(env: Env) -> Vec<Address> {
        crate::verification::InvestorVerificationStorage::get_pending_investors(&env)
    }

    pub fn get_rejected_investors(env: Env) -> Vec<Address> {
        crate::verification::InvestorVerificationStorage::get_rejected_investors(&env)
    }

    pub fn get_investors_by_tier(
        env: Env,
        tier: crate::verification::InvestorTier,
    ) -> Vec<Address> {
        crate::verification::InvestorVerificationStorage::get_investors_by_tier(&env, tier)
    }

    pub fn get_investors_by_risk_level(
        env: Env,
        risk_level: crate::verification::InvestorRiskLevel,
    ) -> Vec<Address> {
        crate::verification::InvestorVerificationStorage::get_investors_by_risk_level(
            &env,
            risk_level,
        )
    }

    pub fn recompute_investor_tier(
        env: Env,
        admin: Address,
        investor: Address,
    ) -> Result<(), QuickLendXError> {
        crate::verification::recompute_investor_tier(&env, &admin, &investor)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_protocol_limits(
        env: Env,
        admin: Address,
        min_invoice_amount: i128,
        min_bid_amount: i128,
        min_bid_bps: u32,
        max_due_date_days: u64,
        grace_period_seconds: u64,
        max_invoices_per_business: u32,
        min_investor_tier: crate::verification::InvestorTier,
    ) -> Result<(), QuickLendXError> {
        crate::protocol_limits::ProtocolLimitsContract::set_protocol_limits(
            env,
            admin,
            min_invoice_amount,
            min_bid_amount,
            min_bid_bps,
            max_due_date_days,
            grace_period_seconds,
            max_invoices_per_business,
            min_investor_tier,
        )
    }

    pub fn get_businesses_paged(
        env: Env,
        status: crate::verification::BusinessVerificationStatus,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::kyc_policy::KycPageResult, QuickLendXError> {
        crate::kyc_policy::get_businesses_paged(&env, status, cursor, limit)
    }

    pub fn get_investors_paged(
        env: Env,
        status: crate::verification::BusinessVerificationStatus,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::kyc_policy::KycPageResult, QuickLendXError> {
        crate::kyc_policy::get_investors_paged(&env, status, cursor, limit)
    }

    // =========================================================================
    // Invoice lifecycle
    // =========================================================================

    pub fn store_invoice(
        env: Env,
        business: Address,
        amount: i128,
        currency: Address,
        due_date: u64,
        description: String,
        category: InvoiceCategory,
        tags: Vec<String>,
        origination_fee_bps: Option<u32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        let _ = origination_fee_bps;
        PauseControl::require_not_paused(&env)?;
        business.require_auth();
        crate::regulatory::require_regulatory_ok(&env, &business)?;
        check_and_record_mutation(&env, &business)?;
        crate::verification::require_business_not_pending(&env, &business)?;
        crate::invoice_amount::validate_invoice_amount_ceiling(amount)?;
        crate::protocol_limits::ProtocolLimitsContract::validate_invoice(
            env.clone(),
            amount,
            due_date,
        )?;
        crate::protocol_limits::check_invoice_limit(&env, &business)?;
        let invoice = crate::invoice::Invoice::new_with_fee_settings(
            &env,
            business,
            amount,
            currency,
            due_date,
            description,
            category,
            tags,
        )?;
        let id = invoice.id.clone();
        InvoiceStorage::store_invoice(&env, &invoice);
        Ok(id)
    }

    pub fn store_invoices_batch(
        env: Env,
        business: Address,
        inputs: Vec<InvoiceInput>,
    ) -> Result<Vec<BytesN<32>>, QuickLendXError> {
        if inputs.is_empty() || inputs.len() > crate::protocol_limits::MAX_BATCH_INVOICES {
            return Err(QuickLendXError::BatchSizeExceeded);
        }

        PauseControl::require_not_paused(&env)?;
        business.require_auth();
        crate::verification::require_business_not_pending(&env, &business)?;

        for input in inputs.iter() {
            require_description_bound(&input.description)?;
            require_tags_bound(&input.tags)?;
            crate::invoice_amount::validate_invoice_amount_ceiling(input.amount)?;
            crate::protocol_limits::ProtocolLimitsContract::validate_invoice(
                env.clone(),
                input.amount,
                input.due_date,
            )?;
            let mut normalized_tags = Vec::new(&env);
            for tag in input.tags.iter() {
                let normalized = crate::verification::normalize_tag(&env, &tag)?;
                if !normalized_tags.contains(&normalized) {
                    if normalized_tags.len() >= crate::invoice::MAX_INVOICE_TAGS {
                        return Err(QuickLendXError::TagLimitExceeded);
                    }
                    normalized_tags.push_back(normalized);
                }
            }
            if input
                .late_payment_penalty_bps
                .map_or(false, |bps| bps > 5_000)
                || input
                    .early_payment_discount_bps
                    .map_or(false, |bps| bps > 5_000)
            {
                return Err(QuickLendXError::InvalidFeeBasisPoints);
            }
        }

        let limits =
            crate::protocol_limits::ProtocolLimitsContract::get_protocol_limits(env.clone());
        let active_count = InvoiceStorage::count_active_business_invoices(&env, &business);
        if limits.max_invoices_per_business > 0
            && active_count.saturating_add(inputs.len()) > limits.max_invoices_per_business
        {
            return Err(QuickLendXError::MaxInvoicesPerBusinessExceeded);
        }

        check_and_record_mutation(&env, &business)?;

        let mut invoices = Vec::new(&env);
        for input in inputs.iter() {
            invoices.push_back(crate::invoice::Invoice::new_with_fee_settings(
                &env,
                business.clone(),
                input.amount,
                input.currency,
                input.due_date,
                input.description,
                input.category,
                input.tags,
                None,
                input.late_payment_penalty_bps,
                input.early_payment_discount_bps,
            )?);
        }

        let mut invoice_ids = Vec::new(&env);
        for invoice in invoices.iter() {
            InvoiceStorage::store_invoice(&env, &invoice);
            invoice_ids.push_back(invoice.id);
        }
        Ok(invoice_ids)
    }

    pub fn invoice_batch_cancel(
        env: Env,
        business: Address,
        invoice_ids: Vec<BytesN<32>>,
    ) -> Result<(), QuickLendXError> {
        if invoice_ids.is_empty() || invoice_ids.len() > crate::protocol_limits::MAX_BATCH_INVOICES
        {
            return Err(QuickLendXError::BatchSizeExceeded);
        }

        PauseControl::require_not_paused(&env)?;
        business.require_auth();
        crate::verification::require_business_not_pending(&env, &business)?;

        let mut invoices = Vec::new(&env);
        for invoice_id in invoice_ids.iter() {
            let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
                .ok_or(QuickLendXError::InvoiceNotFound)?;
            crate::invoice::require_matching_business_invoice_ownership(
                &env,
                &business,
                &invoice,
            )?;
            if InvoiceStorage::is_frozen(&env, &invoice_id) {
                InvoiceStorage::require_lock_within_time_limit(&env, &invoice_id)?;
                return Err(QuickLendXError::InvoiceFrozen);
            }
            if !matches!(
                invoice.status,
                InvoiceStatus::Pending | InvoiceStatus::Verified
            ) {
                return Err(QuickLendXError::InvalidStatus);
            }
            invoices.push_back(invoice);
        }

        check_and_record_mutation(&env, &business)?;
        for mut invoice in invoices.iter() {
            invoice.cancel(&env, business.clone())?;
            InvoiceStorage::update_invoice(&env, &invoice);
        }
        Ok(())
    }

    pub fn get_invoice(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<crate::types::Invoice, QuickLendXError> {
        InvoiceStorage::get_invoice(&env, &invoice_id).ok_or(QuickLendXError::InvoiceNotFound)
    }

    pub fn verify_invoice(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        let mut invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        invoice.verify(&env, admin);
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    pub fn update_invoice_status(
        env: Env,
        invoice_id: BytesN<32>,
        status: InvoiceStatus,
    ) -> Result<(), QuickLendXError> {
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        let mut invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        match (invoice.status, status) {
            (InvoiceStatus::Pending, InvoiceStatus::Verified) => {
                invoice.verify(&env, admin);
            }
            (InvoiceStatus::Verified, InvoiceStatus::Funded) => {
                let amount = invoice.amount;
                invoice.mark_as_funded(&env, admin, amount, env.ledger().timestamp());
            }
            (InvoiceStatus::Funded, InvoiceStatus::Paid) => {
                invoice.mark_as_paid(&env, admin, env.ledger().timestamp());
            }
            _ => return Err(QuickLendXError::InvalidStatus),
        }
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    pub fn cancel_invoice(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        let mut invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        let caller = invoice.business.clone();
        invoice.cancel(&env, caller)?;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Emit the `InvoiceExpired` event for an invoice past its due date.
    ///
    /// Requires `current_timestamp > invoice.due_date`. This entrypoint only
    /// emits the event; it does not change the invoice status. Status
    /// transitions are performed by `mark_invoice_defaulted` (→ `Defaulted`)
    /// or `refund_escrow` (→ `Refunded`).
    pub fn expire_invoice(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        if env.ledger().timestamp() <= invoice.due_date {
            return Err(QuickLendXError::InvalidStatus);
        }
        crate::events::emit_invoice_expired(&env, &invoice);
        Ok(())
    }

    /// Mark a funded invoice as defaulted after its grace period has strictly elapsed.
    ///
    /// Defaulting is allowed only when `ledger.timestamp() > due_date + resolved_grace_period`.
    /// Calls using a timestamp equal to the grace deadline must fail to avoid early liquidation.
    /// Grace resolution order is: explicit override, protocol config, then `DEFAULT_GRACE_PERIOD`.
    ///
    /// # Arguments
    /// * `env` - The environment
    /// * `invoice_id` - The invoice ID to mark as defaulted
    /// * `grace_period` - Optional grace period in seconds. If `None`, uses protocol config or
    ///   `DEFAULT_GRACE_PERIOD` when not configured.
    ///
    /// # Returns
    /// * `Ok(())` if the invoice was successfully marked as defaulted
    /// * `Err(QuickLendXError)` if the operation fails
    pub fn mark_invoice_defaulted(
        env: Env,
        invoice_id: BytesN<32>,
        grace_period: Option<u64>,
    ) -> Result<(), QuickLendXError> {
        crate::defaults::mark_invoice_defaulted(&env, &invoice_id, grace_period)
    }

    /// Check if a funded invoice's grace period has expired and handle default if so.
    ///
    /// Returns `true` if the invoice was defaulted, `false` if the grace period has not yet elapsed.
    /// This is the automated scan path used by off-chain workers to process overdue invoices.
    ///
    /// # Arguments
    /// * `env` - The environment
    /// * `invoice_id` - The invoice ID to check
    /// * `grace_period` - Optional grace period in seconds. If `None`, uses protocol config or
    ///   `DEFAULT_GRACE_PERIOD` when not configured.
    ///
    /// # Returns
    /// * `Ok(true)` if the invoice was defaulted (grace period strictly elapsed)
    /// * `Ok(false)` if the invoice is still within its grace period
    /// * `Err(QuickLendXError)` if the invoice is not in a state that can be defaulted
    pub fn check_invoice_expiration(
        env: Env,
        invoice_id: BytesN<32>,
        grace_period: Option<u64>,
    ) -> Result<bool, QuickLendXError> {
        let invoice = crate::storage::InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;

        if invoice.status != crate::types::InvoiceStatus::Funded {
            return Ok(false);
        }

        let grace = crate::defaults::resolve_grace_period(&env, grace_period)?;
        let current_timestamp = env.ledger().timestamp();
        let grace_deadline = invoice.checked_grace_deadline(grace)?;

        if current_timestamp <= grace_deadline {
            return Ok(false);
        }

        crate::defaults::handle_default(&env, &invoice_id)?;
        Ok(true)
    }

    /// Get the current overdue scan cursor position.
    ///
    /// This is used by off-chain workers to track pagination when scanning
    /// funded invoices for overdue/default handling.
    pub fn get_overdue_scan_cursor(env: Env) -> u32 {
        crate::defaults::get_overdue_scan_cursor(&env)
    }

    /// Scan funded invoices for overdue/default handling and return the count of overdue invoices.
    ///
    /// This is a convenience entrypoint for off-chain workers that want to process
    /// overdue invoices without dealing with pagination cursors.
    /// Uses the protocol-configured grace period and default batch limit.
    pub fn check_overdue_invoices(env: Env) -> Result<u32, QuickLendXError> {
        let grace_period = crate::defaults::resolve_grace_period(&env, None)?;
        let result = crate::defaults::scan_funded_invoice_expirations(
            &env,
            grace_period,
            None, // use default batch limit
        )?;
        Ok(result.overdue_count)
    }

    pub fn get_available_invoices(env: Env) -> Vec<BytesN<32>> {
        InvoiceStorage::get_invoices_by_status(&env, InvoiceStatus::Verified)
    }

    /// Return invoice IDs filtered by debtor acknowledgement status.
    pub fn get_invoices_by_acknowledgement(
        env: Env,
        acknowledged_only: bool,
    ) -> Vec<BytesN<32>> {
        crate::invoice_search::InvoiceSearch::get_invoices_by_acknowledgement(
            &env,
            acknowledged_only,
        )
    }

    /// Search invoices, optionally restricting results to acknowledged invoices.
    pub fn search_invoices(
        env: Env,
        query: String,
        acknowledged_only: bool,
    ) -> Result<Vec<crate::types::SearchResult>, QuickLendXError> {
        crate::invoice_search::InvoiceSearch::search_invoices_filtered(
            &env,
            query,
            acknowledged_only,
        )
    }

    /// Nominate a debtor address on a Pending or Verified invoice.
    ///
    /// Requires authorization from the invoice's business owner.
    pub fn nominate_debtor(
        env: Env,
        invoice_id: BytesN<32>,
        debtor: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::debtor::nominate_debtor(&env, &invoice_id, debtor)
    }

    /// Acknowledge the invoice's exact amount and due date as the nominated debtor.
    ///
    /// Requires authorization from the nominated debtor.
    pub fn acknowledge_invoice(
        env: Env,
        invoice_id: BytesN<32>,
        expected_amount: i128,
        expected_due_date: u64,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::debtor::acknowledge_invoice(
            &env,
            &invoice_id,
            expected_amount,
            expected_due_date,
        )
    }

    /// Revoke the debtor nomination and clear any acknowledgement.
    ///
    /// Requires authorization from the invoice's business owner.
    pub fn revoke_debtor_nomination(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::debtor::revoke_debtor_nomination(&env, &invoice_id)
    }

    /// Returns `true` when the invoice has a valid debtor acknowledgement for
    /// its current terms.
    pub fn is_debtor_acknowledged(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<bool, QuickLendXError> {
        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        let acknowledged = match invoice.debtor.as_ref() {
            Some(debtor) => crate::debtor::is_acknowledged_debtor(&env, &invoice, debtor),
            None => false,
        };
        Ok(acknowledged)
    }

    /// Return all invoice IDs currently in `status`.
    pub fn get_invoices_by_status(env: Env, status: InvoiceStatus) -> Vec<BytesN<32>> {
        InvoiceStorage::get_invoices_by_status(&env, status)
    }

    pub fn get_business_invoices(env: Env, business: Address) -> Vec<BytesN<32>> {
        InvoiceStorage::get_business_invoices(&env, &business)
    }

    pub fn get_business_invoices_paged(
        env: Env,
        business: Address,
        status_filter: Option<InvoiceStatus>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::InvoicePage, QuickLendXError> {
        InvoiceStorage::get_business_invoices_paged(
            &env,
            &business,
            status_filter,
            cursor,
            limit,
        )
    }

    /// Search invoices with status scoping, bounded per-call scan budget, and
    /// opaque generation-bound cursor pagination.
    pub fn search_invoices_paged(
        env: Env,
        query: String,
        status: Option<InvoiceStatus>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::SearchPage, QuickLendXError> {
        crate::invoice_search::InvoiceSearch::search_invoices_paged(
            &env, query, status, cursor, limit,
        )
    }

    pub fn get_whitelisted_currencies_paged(
        env: Env,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorAddressPage, QuickLendXError> {
        crate::currency::CurrencyWhitelist::get_whitelisted_currencies_paged(
            &env, cursor, limit,
        )
    }

    #[deprecated(note = "use get_whitelisted_currencies_paged with an opaque cursor")]
    pub fn get_whitelisted_currency_offset(
        env: Env,
        offset: u32,
        limit: u32,
    ) -> crate::types::PaginatedCurrencies {
        crate::currency::CurrencyWhitelist::get_whitelisted_currency_offset(
            &env, offset, limit,
        )
    }

    pub fn get_whitelisted_currencies(env: Env) -> Vec<Address> {
        crate::currency::CurrencyWhitelist::get_whitelisted_currencies(&env)
    }

    /// Return `true` when `currency` is present in the whitelist.
    ///
    /// This reports membership only. An empty whitelist still accepts every
    /// currency at enforcement time (see [`Self::currency_count`]).
    pub fn is_allowed_currency(env: Env, currency: Address) -> bool {
        crate::currency::CurrencyWhitelist::is_allowed_currency(&env, &currency)
    }

    /// Return the number of currencies in the whitelist.
    pub fn currency_count(env: Env) -> u32 {
        crate::currency::CurrencyWhitelist::currency_count(&env)
    }

    /// Add a batch of currencies to the whitelist (admin only).
    pub fn add_currencies_batch(
        env: Env,
        admin: Address,
        currencies: Vec<Address>,
    ) -> Result<Vec<bool>, QuickLendXError> {
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        crate::protocol_limits::require_batch_size_bound(&currencies)?;
        check_and_record_mutation(&env, &admin)?;
        crate::currency::CurrencyWhitelist::add_currencies_batch(&env, &admin, &currencies)
    }

    /// Remove one currency from the whitelist (admin only).
    pub fn remove_currency(
        env: Env,
        admin: Address,
        currency: Address,
    ) -> Result<(), QuickLendXError> {
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        check_and_record_mutation(&env, &admin)?;
        crate::currency::CurrencyWhitelist::remove_currency(&env, &admin, &currency)
    }

    /// Remove a batch of currencies from the whitelist (admin only).
    pub fn remove_currencies_batch(
        env: Env,
        admin: Address,
        currencies: Vec<Address>,
    ) -> Result<Vec<bool>, QuickLendXError> {
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        crate::protocol_limits::require_batch_size_bound(&currencies)?;
        check_and_record_mutation(&env, &admin)?;
        crate::currency::CurrencyWhitelist::remove_currencies_batch(&env, &admin, &currencies)
    }

    /// Replace the whitelist with the supplied currency addresses (admin only).
    pub fn set_currencies(
        env: Env,
        admin: Address,
        currencies: Vec<Address>,
    ) -> Result<(), QuickLendXError> {
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        crate::protocol_limits::require_batch_size_bound(&currencies)?;
        check_and_record_mutation(&env, &admin)?;
        crate::currency::CurrencyWhitelist::set_currencies(&env, &admin, &currencies)
    }

    /// Clear the currency whitelist (admin only).
    pub fn clear_currencies(env: Env, admin: Address) -> Result<(), QuickLendXError> {
        admin.require_auth();
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        check_and_record_mutation(&env, &admin)?;
        crate::currency::CurrencyWhitelist::clear_currencies(&env, &admin)
    }

    pub fn get_user_notifications(env: Env, user: Address) -> Vec<BytesN<32>> {
        crate::notifications::NotificationSystem::get_user_notifications(&env, &user)
    }

    pub fn get_user_notifications_paged(
        env: Env,
        user: Address,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::notifications::NotificationSystem::get_user_notifications_paged(
            &env, &user, cursor, limit,
        )
    }

    /// Read a single notification by ID.
    pub fn get_notification(
        env: Env,
        notification_id: BytesN<32>,
    ) -> Option<crate::notifications::Notification> {
        crate::notifications::NotificationSystem::get_notification(&env, &notification_id)
    }

    /// Read a user's notification preferences (defaults if never updated).
    pub fn get_notification_preferences(
        env: Env,
        user: Address,
    ) -> crate::notifications::NotificationPreferences {
        crate::notifications::NotificationSystem::get_user_preferences(&env, &user)
    }

    /// O(1) unread notification count for a user.
    pub fn get_notification_unread_count(env: Env, user: Address) -> u32 {
        crate::notifications::NotificationSystem::get_notification_unread_count(&env, &user)
    }

    /// O(1) notification statistics for a user.
    pub fn get_user_notification_stats(
        env: Env,
        user: Address,
    ) -> crate::notifications::NotificationStats {
        crate::notifications::NotificationSystem::get_user_notification_stats(&env, &user)
    }

    /// Recipient-authorised notification preference update.
    pub fn update_notification_preferences(
        env: Env,
        user: Address,
        preferences: crate::notifications::NotificationPreferences,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &user)?;
        crate::notifications::NotificationSystem::update_notification_preferences(
            &env,
            &user,
            preferences,
        )
    }

    /// Recipient-authorised read receipt for one notification.
    pub fn mark_notification_read(
        env: Env,
        user: Address,
        notification_id: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &user)?;
        crate::notifications::NotificationSystem::mark_notification_read(
            &env,
            &user,
            &notification_id,
        )
    }

    /// Recipient-authorised read receipts for up to `MAX_QUERY_LIMIT` notifications.
    pub fn mark_notifications_read_batch(
        env: Env,
        user: Address,
        ids: Vec<BytesN<32>>,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &user)?;
        crate::notifications::NotificationSystem::mark_notifications_read_batch(
            &env, &user, ids,
        )
    }

    /// Admin-only recompute of notification counters for up to `MAX_QUERY_LIMIT` users.
    pub fn recount_notification_counters(
        env: Env,
        admin: Address,
        users: Vec<Address>,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        PauseControl::require_not_paused(&env)?;
        AdminStorage::require_admin(&env, &admin)?;
        check_and_record_mutation(&env, &admin)?;
        crate::notifications::NotificationSystem::recount_notification_counters(
            &env, &admin, users,
        )
    }

    pub fn query_audit_logs_paged(
        env: Env,
        filter: crate::audit::AuditQueryFilter,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::audit::CursorAuditPage, QuickLendXError> {
        crate::audit::AuditStorage::query_audit_logs_paged(&env, &filter, cursor, crate::pagination::cap_query_limit(limit))
    }

    // =========================================================================
    // Analytics
    // =========================================================================

    /// Platform analytics derived live from on-chain state.
    ///
    /// Totals and rates are computed from the invoice status indexes, so the
    /// values always reflect the current ledger state. Read-only; no auth.
    pub fn get_platform_metrics(
        env: Env,
    ) -> Result<crate::analytics::PlatformMetrics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calculate_platform_metrics(&env)
    }

    pub fn get_total_invoice_count(env: Env) -> u32 {
        InvoiceStorage::get_total_count(&env) as u32
    }

    /// Read one immutable audit entry by its identifier.
    pub fn get_audit_entry(
        env: Env,
        audit_id: BytesN<32>,
    ) -> Option<crate::audit::AuditLogEntry> {
        crate::audit::AuditStorage::get_audit_entry(&env, &audit_id)
    }

    /// Return a bounded page of audit entries for an invoice.
    pub fn get_invoice_audit_trail_paged(
        env: Env,
        invoice_id: BytesN<32>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::audit::AuditStorage::get_invoice_audit_trail_paged(
            &env, &invoice_id, cursor, crate::pagination::cap_query_limit(limit),
        )
    }

    /// Return a bounded page of audit entry IDs for an operation.
    pub fn get_audit_entries_by_operation_paged(
        env: Env,
        operation: crate::audit::AuditOperation,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::audit::AuditStorage::get_audit_entries_by_operation_paged(
            &env, &operation, cursor, crate::pagination::cap_query_limit(limit),
        )
    }

    /// Return a bounded page of audit entry IDs for an actor.
    pub fn get_audit_entries_by_actor_paged(
        env: Env,
        actor: Address,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::audit::AuditStorage::get_audit_entries_by_actor_paged(
            &env, &actor, cursor, crate::pagination::cap_query_limit(limit),
        )
    }

    /// Return bounded audit records matching the supplied filter.
    pub fn query_audit_logs(
        env: Env,
        filter: crate::audit::AuditQueryFilter,
        limit: u32,
    ) -> Vec<crate::audit::AuditLogEntry> {
        crate::audit::AuditStorage::query_audit_logs(
            &env, &filter, crate::pagination::cap_query_limit(limit),
        )
    }

    /// Return aggregate audit statistics.
    pub fn get_audit_stats(env: Env) -> crate::audit::AuditStats {
        crate::audit::AuditStorage::get_audit_stats(&env)
    }

    /// Export a versioned read-only analytics snapshot.
    pub fn export_analytics_snapshot(
        env: Env,
    ) -> Result<crate::analytics::AnalyticsSnapshot, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::export_analytics_snapshot(&env)
    }

    /// Calculate financial analytics for a time period.
    pub fn calculate_financial_metrics(
        env: Env,
        period: crate::analytics::TimePeriod,
    ) -> Result<crate::analytics::FinancialMetrics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calculate_financial_metrics(&env, period)
    }

    /// Calculate platform performance analytics.
    pub fn calculate_performance_metrics(
        env: Env,
    ) -> Result<crate::analytics::PerformanceMetrics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calculate_performance_metrics(&env)
    }

    /// Generate and persist a business analytics report for a time period.
    pub fn generate_business_report(
        env: Env,
        business: Address,
        period: crate::analytics::TimePeriod,
    ) -> Result<crate::analytics::BusinessReport, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::generate_business_report(&env, &business, period)
    }

    /// Generate and persist an investor analytics report for a time period.
    pub fn generate_investor_report(
        env: Env,
        investor: Address,
        period: crate::analytics::TimePeriod,
    ) -> Result<crate::analytics::InvestorReport, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::generate_investor_report(&env, &investor, period)
    }

    /// Calculate behavior analytics for a user.
    pub fn calculate_user_behavior_metrics(
        env: Env,
        user: Address,
    ) -> Result<crate::analytics::UserBehaviorMetrics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calculate_user_behavior_metrics(&env, &user)
    }

    /// Calculate investor analytics for an investor.
    pub fn calculate_investor_analytics(
        env: Env,
        investor: Address,
    ) -> Result<crate::analytics::InvestorAnalytics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calculate_investor_analytics(&env, &investor)
    }

    /// Calculate aggregate investor performance metrics.
    pub fn calc_investor_perf_metrics(
        env: Env,
    ) -> Result<crate::analytics::InvestorPerformanceMetrics, QuickLendXError> {
        crate::analytics::AnalyticsCalculator::calc_investor_perf_metrics(&env)
    }

    /// Read a previously generated business report.
    pub fn get_business_report(
        env: Env,
        report_id: BytesN<32>,
    ) -> Option<crate::analytics::BusinessReport> {
        crate::analytics::AnalyticsStorage::get_business_report(&env, &report_id)
    }

    /// Read a previously generated investor report.
    pub fn get_investor_report(
        env: Env,
        report_id: BytesN<32>,
    ) -> Option<crate::analytics::InvestorReport> {
        crate::analytics::AnalyticsStorage::get_investor_report(&env, &report_id)
    }

    /// Read cached user behavior analytics.
    pub fn get_user_behavior(
        env: Env,
        user: Address,
    ) -> Option<crate::analytics::UserBehaviorMetrics> {
        crate::analytics::AnalyticsStorage::get_user_behavior(&env, &user)
    }

    /// Read cached investor analytics.
    pub fn get_investor_analytics(
        env: Env,
        investor: Address,
    ) -> Option<crate::analytics::InvestorAnalytics> {
        crate::analytics::AnalyticsStorage::get_investor_analytics(&env, &investor)
    }

    /// Read cached performance metrics.
    pub fn get_performance_metrics(
        env: Env,
    ) -> Option<crate::analytics::PerformanceMetrics> {
        crate::analytics::AnalyticsStorage::get_performance_metrics(&env)
    }

    /// Read cached investor performance metrics.
    pub fn get_investor_performance(
        env: Env,
    ) -> Option<crate::analytics::InvestorPerformanceMetrics> {
        crate::analytics::AnalyticsStorage::get_investor_performance(&env)
    }

    // =========================================================================
    // Invoice management: upload, tags, category, metadata, lock, queries
    // =========================================================================

    /// Upload an invoice with explicit fee settings.
    ///
    /// Equivalent to [`Self::store_invoice`] but also accepts the late-payment
    /// penalty and early-payment discount. Oversize descriptions or tag vectors
    /// are rejected with `InputTooLarge` before any state is touched.
    #[allow(clippy::too_many_arguments)]
    pub fn upload_invoice(
        env: Env,
        business: Address,
        amount: i128,
        currency: Address,
        due_date: u64,
        description: String,
        category: InvoiceCategory,
        tags: Vec<String>,
        origination_fee_bps: Option<u32>,
        late_payment_penalty_bps: Option<u32>,
        early_payment_discount_bps: Option<u32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        business.require_auth();
        require_description_bound(&description)?;
        require_tags_bound(&tags)?;
        check_and_record_mutation(&env, &business)?;
        crate::verification::require_business_not_pending(&env, &business)?;
        crate::invoice_amount::validate_invoice_amount_ceiling(amount)?;
        crate::protocol_limits::ProtocolLimitsContract::validate_invoice(
            env.clone(),
            amount,
            due_date,
        )?;
        crate::protocol_limits::check_invoice_limit(&env, &business)?;
        let invoice = crate::invoice::Invoice::new_with_fee_settings(
            &env,
            business,
            amount,
            currency,
            due_date,
            description,
            category,
            tags,
            origination_fee_bps,
            late_payment_penalty_bps,
            early_payment_discount_bps,
        )?;
        let id = invoice.id.clone();
        InvoiceStorage::store_invoice(&env, &invoice);
        Ok(id)
    }

    /// Add a (normalised) tag to an invoice owned by `business`.
    pub fn add_invoice_tag(
        env: Env,
        business: Address,
        invoice_id: BytesN<32>,
        tag: String,
    ) -> Result<(), QuickLendXError> {
        let mut invoice = load_invoice_for_owner_write(&env, &business, &invoice_id)?;
        invoice.add_tag(&env, tag)?;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Remove a tag from an invoice owned by `business`.
    pub fn remove_invoice_tag(
        env: Env,
        business: Address,
        invoice_id: BytesN<32>,
        tag: String,
    ) -> Result<(), QuickLendXError> {
        let mut invoice = load_invoice_for_owner_write(&env, &business, &invoice_id)?;
        invoice.remove_tag(tag)?;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Change the category of an invoice owned by `business`.
    pub fn update_invoice_category(
        env: Env,
        business: Address,
        invoice_id: BytesN<32>,
        category: InvoiceCategory,
    ) -> Result<(), QuickLendXError> {
        let mut invoice = load_invoice_for_owner_write(&env, &business, &invoice_id)?;
        invoice.update_category(category);
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Replace the metadata of an invoice owned by `caller`.
    pub fn update_invoice_metadata(
        env: Env,
        caller: Address,
        invoice_id: BytesN<32>,
        metadata: InvoiceMetadata,
    ) -> Result<(), QuickLendXError> {
        require_line_items_bound(&metadata.line_items)?;
        require_description_bound(&metadata.notes)?;
        let mut invoice = load_invoice_for_owner_write(&env, &caller, &invoice_id)?;
        // Ownership and auth were already enforced by the helper above.
        invoice.set_metadata(&env, Some(metadata))?;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Remove all metadata from an invoice owned by `caller`.
    pub fn clear_invoice_metadata(
        env: Env,
        caller: Address,
        invoice_id: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        let mut invoice = load_invoice_for_owner_write(&env, &caller, &invoice_id)?;
        // Ownership and auth were already enforced by the helper above.
        invoice.set_metadata(&env, None)?;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    /// Admin-only: set or clear the hold on an invoice.
    pub fn set_invoice_lock(
        env: Env,
        admin: Address,
        invoice_id: BytesN<32>,
        lock: InvoiceLock,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin_auth(&env, &admin)?;
        InvoiceStorage::get_invoice(&env, &invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
        InvoiceStorage::set_invoice_lock(&env, &invoice_id, lock);
        Ok(())
    }

    pub fn get_invoice_lock(env: Env, invoice_id: BytesN<32>) -> InvoiceLock {
        InvoiceStorage::get_invoice_lock(&env, &invoice_id)
    }

    /// Invoices whose metadata customer name equals `customer_name`.
    pub fn get_invoices_by_customer(env: Env, customer_name: String) -> Vec<BytesN<32>> {
        InvoiceStorage::get_by_customer(&env, &customer_name)
    }

    /// Invoices whose metadata tax id equals `tax_id`.
    pub fn get_invoices_by_tax_id(env: Env, tax_id: String) -> Vec<BytesN<32>> {
        InvoiceStorage::get_by_tax_id(&env, &tax_id)
    }

    /// Status of each requested invoice, in request order (`None` if unknown).
    /// Requests larger than the status-batch bound fail with `InputTooLarge`.
    pub fn get_invoices_by_status_batch(
        env: Env,
        ids: Vec<BytesN<32>>,
    ) -> Result<Vec<Option<InvoiceStatus>>, QuickLendXError> {
        require_status_batch_bound(&ids)?;
        let mut statuses = Vec::new(&env);
        for id in ids.iter() {
            statuses.push_back(InvoiceStorage::get_invoice(&env, &id).map(|i| i.status));
        }
        Ok(statuses)
    }

    /// Number of invoices currently indexed under `status`.
    pub fn get_invoice_count_by_status(env: Env, status: InvoiceStatus) -> u32 {
        InvoiceStorage::get_invoices_by_status(&env, status).len()
    }

    // =========================================================================
    // Bidding
    // =========================================================================

    pub fn place_bid(
        env: Env,
        investor: Address,
        invoice_id: BytesN<32>,
        bid_amount: i128,
        expected_return: i128,
        salt: BytesN<32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        let _ = salt;
        PauseControl::require_not_paused(&env)?;
        investor.require_auth();
        crate::regulatory::require_regulatory_ok(&env, &investor)?;
        check_and_record_mutation(&env, &investor)?;
        crate::verification::require_investor_not_pending(&env, &investor)?;

        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        crate::verification::validate_bid(&env, &invoice, bid_amount, expected_return, &investor)?;

        let bid_id = crate::bid::BidStorage::generate_unique_bid_id(&env);
        let bid = crate::types::Bid {
            bid_id: bid_id.clone(),
            invoice_id,
            investor,
            bid_amount,
            expected_return,
            timestamp: env.ledger().timestamp(),
            status: crate::types::BidStatus::Placed,
            expiration_timestamp: env.ledger().timestamp() + 86_400,
        };
        crate::bid::BidStorage::store_bid(&env, &bid);
        crate::bid::BidStorage::add_bid_to_invoice(&env, &bid.invoice_id, &bid.bid_id);
        Ok(bid_id)
    }

    pub fn accept_bid_and_fund(
        env: Env,
        invoice_id: BytesN<32>,
        bid_id: BytesN<32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::escrow::accept_bid_and_fund(&env, &invoice_id, &bid_id)
        })
    }

    pub fn accept_bid_and_fund_with_key(
        env: Env,
        invoice_id: BytesN<32>,
        bid_id: BytesN<32>,
        request_key: BytesN<32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::escrow::accept_bid_and_fund_with_key(&env, &invoice_id, &bid_id, &request_key)
        })
    }

    pub fn offer_position(env: Env, investment_id: BytesN<32>, buyer: Address, price: i128, expires_at: u64) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::investment_transfer::offer_position(&env, &investment_id, &buyer, price, expires_at)
    }
    pub fn cancel_position_offer(env: Env, investment_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::investment_transfer::cancel_position_offer(&env, &investment_id)
    }
    pub fn accept_position_offer(env: Env, investment_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        crate::investment_transfer::accept_position_offer(&env, &investment_id)
    }
    pub fn get_position_offer(env: Env, investment_id: BytesN<32>) -> Option<crate::investment_transfer::PositionOffer> {
        crate::investment_transfer::get_position_offer(&env, &investment_id)
    }

    /// Accept a bid and fund the invoice, but only if the bid's current revision
    /// matches the expected revision provided by the caller.
    ///
    /// # Security
    /// - Rejects the transaction with [`QuickLendXError::BidStale`] if the bid's
    ///   current `revision` does not match `expected_revision`. This prevents an
    ///   investor from amending a bid after the business has reviewed it but before
    ///   the acceptance transaction lands.
    /// - All other lifecycle checks from `accept_bid_and_fund` are preserved
    ///   (invoice status, business authorization, bid status, expiry, KYC, etc.).
    pub fn accept_bid_and_fund_at_revision(
        env: Env,
        invoice_id: BytesN<32>,
        bid_id: BytesN<32>,
        expected_revision: u32,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::escrow::accept_bid_and_fund_at_revision(&env, &invoice_id, &bid_id, expected_revision)
        })
    }

    pub fn accept_bid(
        env: Env,
        invoice_id: BytesN<32>,
        bid_id: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        Self::accept_bid_and_fund(env, invoice_id, bid_id).map(|_| ())
    }

    // =========================================================================
    // Revolving credit lines
    // =========================================================================

    /// Open an investor-provided credit facility for a business.
    pub fn open_credit_line(
        env: Env,
        investor: Address,
        business: Address,
        currency: Address,
        limit: i128,
        rate_bps: u32,
        max_tenor_secs: u64,
        expires_at: u64,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &investor)?;
        crate::credit_line::open_credit_line(
            &env,
            investor,
            business,
            currency,
            limit,
            rate_bps,
            max_tenor_secs,
            expires_at,
        )
    }

    /// Draw on a credit line to fund a Verified invoice without a bid.
    pub fn draw_credit_line(
        env: Env,
        line_id: BytesN<32>,
        invoice_id: BytesN<32>,
    ) -> Result<BytesN<32>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::credit_line::draw_credit_line(&env, &line_id, &invoice_id)
        })
    }

    /// Freeze a credit line, blocking new draws without affecting existing draws.
    pub fn freeze_credit_line(env: Env, line_id: BytesN<32>) -> Result<(), QuickLendXError> {
        crate::credit_line::freeze_credit_line(&env, &line_id)
    }

    /// Permanently close a credit line for new draws.
    pub fn close_credit_line(env: Env, line_id: BytesN<32>) -> Result<(), QuickLendXError> {
        crate::credit_line::close_credit_line(&env, &line_id)
    }

    /// Look up a credit line by id.
    pub fn get_credit_line(
        env: Env,
        line_id: BytesN<32>,
    ) -> Result<crate::credit_line::CreditLine, QuickLendXError> {
        crate::credit_line::get_credit_line(&env, &line_id)
    }

    /// Cursor-paged credit lines for a business.
    pub fn get_credit_lines_for_business(
        env: Env,
        business: Address,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::credit_line::CursorCreditLinesPage, QuickLendXError> {
        crate::credit_line::get_credit_lines_for_business(&env, &business, cursor, limit)
    }

    /// Cursor-paged credit lines for an investor.
    pub fn get_credit_lines_for_investor(
        env: Env,
        investor: Address,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::credit_line::CursorCreditLinesPage, QuickLendXError> {
        crate::credit_line::get_credit_lines_for_investor(&env, &investor, cursor, limit)
    }

    pub fn withdraw_bid(env: Env, bid_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        let mut bid = crate::bid::BidStorage::get_bid(&env, &bid_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        bid.investor.require_auth();

        if bid.status != crate::types::BidStatus::Placed {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        if bid.is_expired(env.ledger().timestamp()) {
            bid.status = crate::types::BidStatus::Expired;
            crate::bid::BidStorage::update_bid(&env, &bid);
            crate::events::emit_bid_expired(&env, &bid);
            return Err(QuickLendXError::OperationNotAllowed);
        }

        bid.status = crate::types::BidStatus::Withdrawn;
        crate::bid::BidStorage::update_bid(&env, &bid);
        crate::events::emit_bid_withdrawn(&env, &bid);
        Ok(())
    }

    pub fn cleanup_expired_bids(env: Env, invoice_id: BytesN<32>) -> Result<u32, QuickLendXError> {
        crate::bid::BidStorage::cleanup_expired_bids(&env, &invoice_id)
    }

    pub fn get_bid(env: Env, bid_id: BytesN<32>) -> Option<crate::types::Bid> {
        crate::bid::BidStorage::get_bid(&env, &bid_id)
    }

    pub fn get_bids_for_invoice(env: Env, invoice_id: BytesN<32>) -> Vec<crate::types::Bid> {
        let ids = crate::bid::BidStorage::get_bids_for_invoice(&env, &invoice_id);
        let mut bids = Vec::new(&env);
        for id in ids.iter() {
            if let Some(bid) = crate::bid::BidStorage::get_bid(&env, &id) {
                bids.push_back(bid);
            }
        }
        bids
    }

    pub fn get_ranked_bids(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<Vec<crate::types::Bid>, QuickLendXError> {
        crate::bid::BidStorage::rank_bids(&env, &invoice_id)
    }

    pub fn get_ranked_bids_paged(
        env: Env,
        invoice_id: BytesN<32>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBidsPage, QuickLendXError> {
        crate::bid::BidStorage::rank_bids_paged(&env, &invoice_id, cursor, limit)
    }

    pub fn get_best_bid(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<Option<crate::types::Bid>, QuickLendXError> {
        crate::bid::BidStorage::get_best_bid(&env, &invoice_id)
    }

    pub fn get_bids_by_status(
        env: Env,
        invoice_id: BytesN<32>,
        status: crate::types::BidStatus,
    ) -> Result<Vec<crate::types::Bid>, QuickLendXError> {
        crate::bid::BidStorage::get_bids_by_status(&env, &invoice_id, status)
    }

    pub fn get_bids_by_investor(
        env: Env,
        invoice_id: BytesN<32>,
        investor: Address,
    ) -> Result<Vec<crate::types::Bid>, QuickLendXError> {
        crate::bid::BidStorage::get_bids_by_investor(&env, &invoice_id, &investor)
    }

    pub fn get_investor_active_exposure(
        env: Env,
        investor: Address,
    ) -> Result<i128, QuickLendXError> {
        crate::payments::get_investor_exposure(&env, &investor)
    }

    pub fn get_investor_available_capacity(
        env: Env,
        investor: Address,
    ) -> Result<i128, QuickLendXError> {
        crate::payments::get_investor_available_capacity(&env, &investor)
    }

    pub fn validate_funding_commitment(
        env: Env,
        investor: Address,
        amount: i128,
    ) -> Result<(), QuickLendXError> {
        crate::payments::validate_funding_commitment(&env, &investor, amount)
    }

    // =========================================================================
    // Escrow
    // =========================================================================

    pub fn get_escrow_details(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<crate::payments::Escrow, QuickLendXError> {
        crate::payments::EscrowStorage::get_escrow_by_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)
    }

    /// Admin-only lookup of an escrow by its direct `escrow_id`.
    ///
    /// Unlike `get_escrow_details` (which looks up by invoice), this returns
    /// the escrow record keyed by `escrow_id`. Requires the caller to be the
    /// current admin.
    pub fn admin_get_escrow(
        env: Env,
        admin: Address,
        escrow_id: BytesN<32>,
    ) -> Result<crate::payments::Escrow, QuickLendXError> {
        admin.require_auth();
        crate::admin::AdminStorage::require_admin(&env, &admin)?;
        crate::payments::EscrowStorage::get_escrow(&env, &escrow_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)
    }

    pub fn release_escrow(
        env: Env,
        invoice_id: BytesN<32>,
        business: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::payments::release_escrow(&env, &invoice_id, &business)
        })
    }

    /// Admin-only: refund a funded invoice's escrow back to the investor.
    ///
    /// Convenience wrapper around [`crate::escrow::refund_escrow_funds`] that
    /// reads the admin from storage. Transitions the invoice to `Refunded`.
    pub fn refund_escrow(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        let admin = AdminStorage::get_admin(&env).ok_or(QuickLendXError::NotAdmin)?;
        with_payment_guard(&env, || {
            crate::escrow::refund_escrow_funds(&env, &invoice_id, &admin)
        })
    }

    /// Return the escrow status for an invoice.
    ///
    /// # Errors
    /// * `QuickLendXError::StorageKeyNotFound` — no escrow record exists for
    ///   the given invoice.
    pub fn get_escrow_status(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<crate::payments::EscrowStatus, QuickLendXError> {
        crate::payments::EscrowStorage::get_escrow_status(&env, &invoice_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)
    }

    /// Release a funded invoice's escrow to the business.
    ///
    /// The invoice must be `Funded` and its escrow must be `Held`.
    /// `payments::release_escrow` enforces that the escrow's business authorizes
    /// the call, and `EscrowStatus::verify_transition` rejects any transition
    /// other than `Held -> Released`, so a second release fails with
    /// `InvalidStatus`.
    pub fn release_escrow_funds(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        if invoice.status != InvoiceStatus::Funded {
            return Err(QuickLendXError::InvalidStatus);
        }
        let escrow = crate::payments::EscrowStorage::get_escrow_by_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvalidStatus)?;
        with_payment_guard(&env, || {
            crate::payments::release_escrow(&env, &invoice_id, &escrow.business)
        })
    }

    /// Refund a funded invoice's escrow back to the investor.
    ///
    /// Authorized for the contract admin or the invoice's business. Delegates to
    /// `escrow::refund_escrow_funds`, which enforces that authorization matrix
    /// and the `Held -> Refunded` escrow transition.
    pub fn refund_escrow_funds(
        env: Env,
        invoice_id: BytesN<32>,
        caller: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::escrow::refund_escrow_funds(&env, &invoice_id, &caller)
        })
    }

    /// Record `caller`'s approval for an early escrow release.
    ///
    /// Ported from the contract reference surface as-is: the approval bookkeeping
    /// for early release is not yet wired into `release_escrow_funds`, so this
    /// entrypoint currently succeeds without side effects.
    pub fn approve_early_escrow_release(
        env: Env,
        invoice_id: BytesN<32>,
        caller: Address,
    ) -> Result<(), QuickLendXError> {
        let _ = (&env, &invoice_id, &caller);
        Ok(())
    }

    /// Mark an invoice as completed (paid) by its owning business.
    ///
    /// Idempotent on `nonce`; only an invoice that is still open for funding may
    /// be completed.
    pub fn complete_invoice(
        env: Env,
        caller: Address,
        invoice_id: BytesN<32>,
        nonce: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        if crate::idempotency::idempotency_exists(&env, &nonce) {
            return Ok(());
        }
        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        check_and_record_mutation(&env, &invoice.business)?;
        let invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        if !invoice.is_available_for_funding() {
            return Err(QuickLendXError::InvoiceNotAvailableForFunding);
        }
        let mut invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        crate::invoice::require_matching_business_invoice_ownership(&env, &caller, &invoice)?;
        caller.require_auth();
        invoice.mark_as_paid(&env, caller.clone(), env.ledger().timestamp());
        InvoiceStorage::update_invoice(&env, &invoice);
        crate::idempotency::store_idempotency(&env, &nonce);
        Ok(())
    }

    /// Freeze an invoice (admin only).
    ///
    /// Emits `InvoiceFrozen` with the appeals channel so off-chain consumers can
    /// surface the appeals path to the affected business.
    pub fn freeze_invoice(
        env: Env,
        admin: Address,
        invoice_id: BytesN<32>,
        reason: BusinessFreezeReason,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin_auth(&env, &admin)?;
        InvoiceStorage::set_frozen(&env, &invoice_id, true, Some(reason));
        InvoiceStorage::set_freeze_info(
            &env,
            &invoice_id,
            &crate::types::FreezeInfo {
                reason: reason.clone(),
                frozen_by: admin.clone(),
                frozen_at: env.ledger().timestamp(),
            },
        );
        crate::events::emit_invoice_frozen(&env, &invoice_id, &admin, reason.label());
        Ok(())
    }

    pub fn unfreeze_invoice(
        env: Env,
        admin: Address,
        invoice_id: BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin(&env, &admin)?;
        InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        InvoiceStorage::set_frozen(&env, &invoice_id, false, None);
        InvoiceStorage::remove_freeze_info(&env, &invoice_id);
        Ok(())
    }

    pub fn get_invoice_freeze_info(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Option<crate::types::FreezeInfo> {
        InvoiceStorage::get_freeze_info(&env, &invoice_id)
    }

    pub fn freeze_investor(
        env: Env,
        admin: Address,
        investor: Address,
        reason: crate::types::InvestorFreezeReason,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin(&env, &admin)?;
        crate::verification::get_investor_verification(&env, &investor)
            .ok_or(QuickLendXError::KYCNotFound)?;
        InvoiceStorage::set_investor_freeze_info(
            &env,
            &investor,
            &crate::types::InvestorFreezeInfo {
                reason,
                frozen_by: admin.clone(),
                frozen_at: env.ledger().timestamp(),
            },
        );
        crate::events::emit_investor_frozen(
            &env,
            &investor,
            &admin,
            &reason,
        );
        Ok(())
    }

    pub fn unfreeze_investor(
        env: Env,
        admin: Address,
        investor: Address,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin(&env, &admin)?;
        crate::verification::get_investor_verification(&env, &investor)
            .ok_or(QuickLendXError::KYCNotFound)?;
        InvoiceStorage::remove_investor_freeze_info(&env, &investor);
        crate::events::emit_investor_unfrozen(&env, &investor, &admin);
        Ok(())
    }

    pub fn get_investor_freeze_info(
        env: Env,
        investor: Address,
    ) -> Option<crate::types::InvestorFreezeInfo> {
        InvoiceStorage::get_investor_freeze_info(&env, &investor)
    }

    // =========================================================================
    // Investment queries
    // =========================================================================

    /// Get the investment snapshot for an invoice (returns None when not funded).
    pub fn get_investment(env: Env, invoice_id: BytesN<32>) -> Option<Investment> {
        crate::investment::InvestmentStorage::get_investment_by_invoice(&env, &invoice_id)
    }

    /// Get the investment for an invoice (panics if not funded — test helper).
    pub fn get_invoice_investment(env: Env, invoice_id: BytesN<32>) -> Investment {
        crate::investment::InvestmentStorage::get_investment_by_invoice(&env, &invoice_id)
            .unwrap_or_else(|| panic!("invoice has no investment"))
    }

    pub fn get_investments_by_investor(env: Env, investor: Address) -> Vec<BytesN<32>> {
        crate::investment::InvestmentStorage::get_investments_by_investor(&env, &investor)
    }

    pub fn withdraw_investment(
        env: Env,
        invoice_id: BytesN<32>,
        investor: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::escrow::withdraw_investment(&env, &invoice_id, &investor)
        })
    }

    pub fn get_investor_investments_paged(
        env: Env,
        investor: Address,
        status_filter: Option<crate::types::InvestmentStatus>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::investment_queries::InvestmentQueries::get_investor_investments_paged(
            &env,
            &investor,
            status_filter,
            cursor,
            limit,
        )
    }

    // =========================================================================
    // Settlement & Repayment
    // =========================================================================

    /// Record a partial payment toward an invoice from the business or its
    /// acknowledged debtor.
    ///
    /// `payer` must be the invoice's business owner or its acknowledged debtor
    /// and must authorize the call. `transaction_id` must be a 64-character
    /// lowercase hex string (or empty to bypass the nonce-deduplication check).
    pub fn process_partial_payment(
        env: Env,
        invoice_id: BytesN<32>,
        payer: Address,
        payment_amount: i128,
        transaction_id: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::settlement::process_partial_payment(
                &env,
                &invoice_id,
                &payer,
                payment_amount,
                transaction_id,
            )
        })
    }

    /// Fully settle an invoice with a single payment from the business or its
    /// acknowledged debtor.
    ///
    /// `snap` is an investment snapshot obtained from `get_investment` — the
    /// contract verifies it matches the stored investment to guard against
    /// stale reads racing with concurrent state changes. `payer` must be the
    /// business owner or the acknowledged debtor and must authorize the call.
    pub fn settle_invoice(
        env: Env,
        invoice_id: BytesN<32>,
        payment_amount: i128,
        snap: Investment,
        payer: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        // Verify the caller-supplied snapshot is fresh.
        let stored =
            crate::investment::InvestmentStorage::get_investment_by_invoice(&env, &invoice_id)
                .ok_or(QuickLendXError::StorageKeyNotFound)?;
        if stored.investment_id != snap.investment_id || stored.amount != snap.amount {
            return Err(QuickLendXError::StaleInvestmentSnapshot);
        }
        with_payment_guard(&env, || {
            crate::settlement::settle_invoice(&env, &invoice_id, payment_amount, &snap, &payer)
        })
    }

    /// Batch settle multiple invoices in a single atomic transaction.
    ///
    /// All-or-nothing: any failing item reverts the entire batch.
    pub fn settle_invoices_batch(
        env: Env,
        business: Address,
        items: Vec<(BytesN<32>, i128, String)>,
    ) -> Result<Vec<crate::settlement::BatchItemResult>, QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        business.require_auth();
        crate::settlement::settle_invoices_batch(&env, &business, items)
    }

    /// Returns the settlement progress for an invoice.
    pub fn get_invoice_progress(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Result<crate::settlement::Progress, QuickLendXError> {
        crate::settlement::get_invoice_progress(&env, &invoice_id)
    }

    /// Returns the number of recorded payments for an invoice.
    pub fn get_payment_count(env: Env, invoice_id: BytesN<32>) -> Result<u32, QuickLendXError> {
        crate::settlement::get_payment_count(&env, &invoice_id)
    }

    /// Returns a paginated slice of payment records.
    ///
    /// `limit` is capped at `get_settlement_batch_size_max()` (50).
    pub fn get_payment_records(
        env: Env,
        invoice_id: BytesN<32>,
        from: u32,
        limit: u32,
    ) -> Result<Vec<crate::settlement::SettlementPaymentRecord>, QuickLendXError> {
        let capped = limit.min(crate::settlement::MAX_SETTLEMENT_BATCH_SIZE_SOFT_CAP);
        crate::settlement::get_payment_records(&env, &invoice_id, from, capped)
    }

    pub fn get_payment_records_paged(
        env: Env,
        invoice_id: BytesN<32>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::settlement::CursorPaymentRecordsPage, QuickLendXError> {
        crate::settlement::get_payment_records_paged(&env, &invoice_id, cursor, limit)
    }

    /// Returns `true` if the invoice has been fully settled.
    pub fn is_invoice_finalized(env: Env, invoice_id: BytesN<32>) -> Result<bool, QuickLendXError> {
        crate::settlement::is_invoice_finalized(&env, &invoice_id)
    }

    // =========================================================================
    // Post-default Recovery
    // =========================================================================

    /// Record a late business repayment on a defaulted invoice.
    ///
    /// Authorized for the invoice business or the protocol admin.
    pub fn record_default_recovery(
        env: Env,
        invoice_id: BytesN<32>,
        payer: Address,
        amount: i128,
        transaction_id: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || {
            crate::recovery::record_default_recovery(
                &env,
                &invoice_id,
                &payer,
                amount,
                transaction_id,
            )
        })
    }

    /// Return the recovery ledger for an invoice, if recovery was initialized.
    pub fn get_recovery_ledger(
        env: Env,
        invoice_id: BytesN<32>,
    ) -> Option<crate::types::RecoveryLedger> {
        crate::recovery::get_recovery_ledger(&env, &invoice_id)
    }

    /// Admin-only: close recovery and write off the unrecovered remainder.
    pub fn close_recovery(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        with_payment_guard(&env, || crate::recovery::close_recovery(&env, &invoice_id))
    }

    /// Recommended page size for off-chain consumers fetching payment records.
    pub fn get_settlement_batch_size(env: Env) -> u32 {
        let _ = env;
        crate::settlement::default_settlement_batch_size_soft_cap()
    }

    /// Hard upper bound on the number of payment records per query.
    pub fn get_settlement_batch_size_max(env: Env) -> u32 {
        let _ = env;
        crate::settlement::max_settlement_batch_size_soft_cap()
    }

    // =========================================================================
    // Dispute Lifecycle
    // =========================================================================

    /// Open a new dispute on an invoice.
    ///
    /// `creator` must be the business owner or the investor on the invoice and
    /// must sign the transaction. Wraps `dispute::create_dispute`.
    pub fn create_dispute(
        env: Env,
        invoice_id: BytesN<32>,
        creator: Address,
        reason: String,
        evidence: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &creator)?;
        crate::dispute::create_dispute(&env, &invoice_id, &creator, &reason, &evidence)
    }

    /// Advance a `Disputed` dispute to `UnderReview` (admin only).
    pub fn put_dispute_under_review(
        env: Env,
        invoice_id: BytesN<32>,
        admin: Address,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &admin)?;
        crate::dispute::put_dispute_under_review(&env, &admin, &invoice_id)
    }

    /// Resolve a dispute with a free-text resolution (admin + registered arbiter).
    pub fn resolve_dispute(
        env: Env,
        invoice_id: BytesN<32>,
        admin: Address,
        resolution: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &admin)?;
        with_payment_guard(&env, || {
            crate::dispute::resolve_dispute(&env, &admin, &invoice_id, &resolution)
        })
    }

    /// Resolve a dispute with a structured outcome (admin + registered arbiter).
    pub fn resolve_dispute_structured(
        env: Env,
        invoice_id: BytesN<32>,
        admin: Address,
        outcome: DisputeResolution,
        note: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        check_and_record_mutation(&env, &admin)?;
        with_payment_guard(&env, || {
            crate::dispute::resolve_dispute_structured(&env, &admin, &invoice_id, outcome, &note)
        })
    }

    /// Return the dispute details for an invoice, or `None` if no dispute exists.
    pub fn get_dispute_details(env: Env, invoice_id: BytesN<32>) -> Option<Dispute> {
        crate::dispute::get_dispute_details(&env, &invoice_id)
    }

    /// Return all invoice IDs that have ever entered the dispute lifecycle.
    pub fn get_invoices_with_disputes(env: Env) -> Vec<BytesN<32>> {
        crate::dispute::get_invoices_with_disputes(&env)
    }

    pub fn get_invoices_with_disputes_paged(
        env: Env,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::dispute::get_invoices_with_disputes_paged(&env, cursor, limit)
    }

    /// Filter dispute-indexed invoices by their current dispute status.
    pub fn get_invoices_by_dispute_status(env: Env, status: DisputeStatus) -> Vec<BytesN<32>> {
        crate::dispute::get_invoices_by_dispute_status(&env, &status)
    }

    pub fn get_disputes_by_status_paged(
        env: Env,
        status: DisputeStatus,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorBytes32Page, QuickLendXError> {
        crate::dispute::get_invoices_by_dispute_status_paged(
            &env, &status, cursor, limit,
        )
    }

    /// Return a paginated dispute timeline for an invoice.
    pub fn get_dispute_timeline(
        env: Env,
        invoice_id: BytesN<32>,
        offset: u32,
        limit: u32,
    ) -> Result<crate::dispute_timeline::DisputeTimeline, QuickLendXError> {
        crate::dispute_timeline::get_dispute_timeline(&env, &invoice_id, offset, limit)
    }

    pub fn get_dispute_timeline_paged(
        env: Env,
        invoice_id: BytesN<32>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::dispute_timeline::CursorDisputeTimeline, QuickLendXError> {
        crate::dispute_timeline::get_dispute_timeline_paged(&env, &invoice_id, cursor, limit)
    }

    /// Update the evidence on an open (Disputed) dispute. Creator-only, immutable once UnderReview.
    pub fn update_dispute_evidence(
        env: Env,
        invoice_id: BytesN<32>,
        creator: Address,
        new_evidence: String,
    ) -> Result<(), QuickLendXError> {
        PauseControl::require_not_paused(&env)?;
        creator.require_auth();
        check_and_record_mutation(&env, &creator)?;

        crate::verification::validate_dispute_evidence(&new_evidence)?;

        let mut invoice = InvoiceStorage::get_invoice(&env, &invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;

        // Only the original creator may update evidence.
        if invoice.dispute.created_by != creator {
            return Err(QuickLendXError::DisputeNotAuthorized);
        }

        // Evidence is immutable once review has started.
        match invoice.dispute_status {
            DisputeStatus::Disputed => {}
            DisputeStatus::None => return Err(QuickLendXError::DisputeNotFound),
            _ => return Err(QuickLendXError::InvalidStatus),
        }

        invoice.dispute.evidence = new_evidence;
        InvoiceStorage::update_invoice(&env, &invoice);
        Ok(())
    }

    // =========================================================================
    // Arbiter Registry
    // =========================================================================

    /// Register a new dispute arbiter (admin only).
    pub fn register_arbiter(
        env: Env,
        admin: Address,
        arbiter: Address,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        ArbiterStorage::register_arbiter(&env, &admin, &arbiter)
    }

    /// Revoke a registered dispute arbiter (admin only).
    pub fn unregister_arbiter(
        env: Env,
        admin: Address,
        arbiter: Address,
    ) -> Result<(), QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        ArbiterStorage::unregister_arbiter(&env, &admin, &arbiter)
    }

    /// Return all registered arbiters.
    pub fn list_arbiters(env: Env) -> Vec<Address> {
        ArbiterStorage::list_arbiters(&env)
    }

    /// Return `true` if `addr` is a registered dispute arbiter.
    pub fn is_arbiter(env: Env, addr: Address) -> bool {
        ArbiterStorage::is_arbiter(&env, &addr)
    }

    /// Configure the distinct-arbiter quorum for structured dispute resolutions.
    pub fn set_dispute_quorum(
        env: Env,
        admin: Address,
        quorum: u32,
    ) -> Result<(), QuickLendXError> {
        ArbiterStorage::set_dispute_quorum(&env, &admin, quorum)
    }

    /// Return the configured dispute-resolution quorum (default: 1).
    pub fn get_dispute_quorum(env: Env) -> u32 {
        ArbiterStorage::get_dispute_quorum(&env)
    }

    // ── Backup Management ────────────────────────────────────────────────────

    /// Create a backup of all invoices across all statuses.
    ///
    /// Returns the backup ID.
    pub fn create_backup(
        env: Env,
        admin: Address,
        description: String,
    ) -> Result<BytesN<32>, errors::QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        admin.require_auth();
        admin::AdminStorage::require_admin(&env, &admin)?;

        if description.len() > 128 {
            return Err(errors::QuickLendXError::InvalidDescription);
        }

        let all_invoices = backup::BackupStorage::get_all_invoices(&env);
        let backup_id = backup::BackupStorage::generate_backup_id(&env);

        let backup = backup::Backup {
            backup_id: backup_id.clone(),
            timestamp: env.ledger().timestamp(),
            description,
            invoice_count: all_invoices.len(),
            status: backup::BackupStatus::Active,
            format_version: 2,
        };

        backup::BackupStorage::store_backup(&env, &backup, Some(&all_invoices))?;
        backup::BackupStorage::store_backup_data(&env, &backup_id, &all_invoices);
        backup::BackupStorage::add_to_backup_list(&env, &backup_id);

        backup::BackupStorage::cleanup_old_backups(&env)?;

        Ok(backup_id)
    }

    /// Restore all invoices from a backup.
    ///
    /// Clears all existing invoices and restores from the backup snapshot.
    /// Returns the number of invoices restored.
    pub fn restore_backup(
        env: Env,
        admin: Address,
        backup_id: BytesN<32>,
    ) -> Result<u32, errors::QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        admin.require_auth();
        admin::AdminStorage::require_admin(&env, &admin)?;
        backup::BackupStorage::restore_from_backup(&env, &backup_id)
    }

    /// Set the backup retention policy.
    pub fn set_backup_retention_policy(
        env: Env,
        admin: Address,
        max_backups: u32,
        max_age_seconds: u64,
        enabled: bool,
    ) -> Result<(), errors::QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        admin.require_auth();
        admin::AdminStorage::require_admin(&env, &admin)?;

        let policy = backup::BackupRetentionPolicy {
            max_backups,
            max_age_seconds,
            auto_cleanup_enabled: enabled,
        };
        backup::BackupStorage::set_retention_policy(&env, &policy);
        Ok(())
    }

    /// Archive a backup (mark it as no longer active).
    pub fn archive_backup(
        env: Env,
        admin: Address,
        backup_id: BytesN<32>,
    ) -> Result<(), errors::QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        admin.require_auth();
        admin::AdminStorage::require_admin(&env, &admin)?;
        governance::require_no_open_governance_proposal(&env)?;

        let mut backup = backup::BackupStorage::get_backup(&env, &backup_id)
            .ok_or(errors::QuickLendXError::OperationNotAllowed)?;
        backup.status = backup::BackupStatus::Archived;
        backup::BackupStorage::update_backup(&env, &backup)?;
        backup::BackupStorage::remove_from_backup_list(&env, &backup_id);
        Ok(())
    }

    /// Clean up old backups according to the retention policy.
    ///
    /// Returns the number of backups removed.
    pub fn cleanup_backups(env: Env, admin: Address) -> Result<u32, errors::QuickLendXError> {
        crate::upgrade::UpgradeControl::require_no_pending_upgrade(&env)?;
        admin.require_auth();
        admin::AdminStorage::require_admin(&env, &admin)?;
        backup::BackupStorage::cleanup_old_backups(&env)
    }

    // ── Backup Views ─────────────────────────────────────────────────────────

    /// Get all backup IDs.
    pub fn get_backups(env: Env) -> Vec<BytesN<32>> {
        backup::BackupStorage::get_all_backups(&env)
    }

    /// Get backup details by ID.
    pub fn get_backup_details(env: Env, backup_id: BytesN<32>) -> Option<backup::Backup> {
        backup::BackupStorage::get_backup(&env, &backup_id)
    }

    /// Validate a backup without mutating state.
    ///
    /// Returns `true` if the backup is valid and can be restored.
    pub fn validate_backup(env: Env, backup_id: BytesN<32>) -> bool {
        backup::BackupStorage::validate_backup(&env, &backup_id).is_ok()
    }

    /// Preview which backups would be cleaned up by the retention policy.
    pub fn preview_cleanup_backups(env: Env) -> backup::BackupCleanupDryRunReport {
        backup::BackupStorage::preview_cleanup_old_backups(&env)
    }

    // ── Storage Migration Runner ─────────────────────────────────────────────

    /// Plan and initiate a resumable storage migration from `from` to `to` (admin only).
    pub fn migration_plan(
        env: Env,
        admin: Address,
        from: u32,
        to: u32,
    ) -> Result<migration::MigrationPlan, errors::QuickLendXError> {
        migration::MigrationRunner::plan(&env, &admin, from, to)
    }

    /// Execute one bounded step of the active storage migration (admin only).
    pub fn migration_run_step(
        env: Env,
        admin: Address,
        limit: u32,
    ) -> Result<migration::MigrationStepResult, errors::QuickLendXError> {
        migration::MigrationRunner::run_step(&env, &admin, limit)
    }

    /// Preview the next storage migration step without mutating state (admin only).
    pub fn migration_dry_run(
        env: Env,
        admin: Address,
        limit: u32,
    ) -> Result<migration::MigrationDryRunReport, errors::QuickLendXError> {
        migration::MigrationRunner::dry_run(&env, &admin, limit)
    }

    /// Return the current storage migration status.
    pub fn migration_status(env: Env) -> migration::MigrationStatus {
        migration::MigrationRunner::status(&env)
    }

    /// Roll back an in-progress storage migration (admin only).
    pub fn migration_rollback(env: Env, admin: Address) -> Result<(), errors::QuickLendXError> {
        migration::MigrationRunner::rollback(&env, &admin)
    }

    /// Return the persisted completion record for a migrated schema version.
    pub fn get_migration_record(
        env: Env,
        version: u32,
    ) -> Option<migration::MigrationVersionRecord> {
        migration::MigrationRunner::get_version_record(&env, version)
    }

    // =========================================================================
    // Vesting
    // =========================================================================

    /// Create a time-locked vesting schedule for `beneficiary`.
    ///
    /// Locks `total_amount` of `token` in contract custody and releases it
    /// linearly from `start_time` to `end_time`, gated by a `cliff_seconds`
    /// cliff. Returns the new schedule id.
    ///
    /// # Authorization
    /// Requires the current admin to authorize and pays for the tokens.
    ///
    /// # Errors
    /// - `InvalidAmount` if `total_amount <= 0`
    /// - `InvalidTimestamp` if the timeline is backdated/non-monotonic or the
    ///   cliff eliminates the post-cliff window
    /// - `NotAdmin` if `admin` is not the stored admin
    pub fn create_vesting_schedule(
        env: Env,
        admin: Address,
        token: Address,
        beneficiary: Address,
        total_amount: i128,
        start_time: u64,
        cliff_seconds: u64,
        end_time: u64,
    ) -> Result<u64, QuickLendXError> {
        crate::vesting::Vesting::create_schedule(
            &env,
            &admin,
            token,
            beneficiary,
            total_amount,
            start_time,
            cliff_seconds,
            end_time,
        )
    }

    /// Return the vesting schedule with `id`, if it exists.
    pub fn get_vesting_schedule(env: Env, id: u64) -> Option<crate::vesting::VestingSchedule> {
        crate::vesting::Vesting::get_schedule(&env, id)
    }

    /// Aggregated vesting summary for `user` across all of their schedules.
    pub fn get_vesting_summary(env: Env, user: Address) -> crate::vesting::VestingSummary {
        crate::vesting::Vesting::get_summary_for_user(&env, &user)
    }

    /// Total amount vested for schedule `id` at the current ledger time.
    ///
    /// Returns `None` if the schedule does not exist.
    pub fn get_vesting_vested(env: Env, id: u64) -> Option<i128> {
        crate::vesting::Vesting::get_schedule(&env, id)
            .and_then(|s| crate::vesting::Vesting::vested_amount(&env, &s).ok())
    }

    /// Amount currently releasable for schedule `id` at the current ledger time.
    ///
    /// Returns `None` if the schedule does not exist.
    pub fn get_vesting_releasable(env: Env, id: u64) -> Option<i128> {
        crate::vesting::Vesting::get_schedule(&env, id)
            .and_then(|s| crate::vesting::Vesting::releasable_amount(&env, &s).ok())
    }

    /// Release the currently releasable tokens for schedule `id` to its
    /// beneficiary and return the amount transferred.
    ///
    /// # Authorization
    /// Requires the schedule's beneficiary to authorize the call.
    ///
    /// # Errors
    /// - `Unauthorized` if the caller is not the beneficiary
    /// - `InvalidTimestamp` if called before the cliff
    /// - Returns `Ok(0)` when nothing remains to release (idempotent)
    pub fn release_vested_tokens(
        env: Env,
        beneficiary: Address,
        id: u64,
    ) -> Result<i128, QuickLendXError> {
        crate::vesting::Vesting::release(&env, &beneficiary, id)
    }

    /// Alias of [`Self::release_vested_tokens`].
    pub fn release_vesting(
        env: Env,
        beneficiary: Address,
        id: u64,
    ) -> Result<i128, QuickLendXError> {
        crate::vesting::Vesting::release(&env, &beneficiary, id)
    }

    /// Alias of [`Self::get_releasable_vesting`].
    pub fn get_releasable_vesting(env: Env, id: u64) -> Option<i128> {
        Self::get_vesting_releasable(env, id)
    }

    /// Return transport-friendly freshness metadata for client-side drift checks.
    ///
    /// Read-only diagnostic entrypoint: requires no authorization and remains
    /// callable while the contract is paused.
    pub fn get_freshness(
        env: Env,
        indexed_ledger_seq: u32,
        indexed_ledger_timestamp: u64,
        offset: u32,
    ) -> crate::freshness::FreshnessMetadata {
        crate::freshness::FreshnessMetadata::from_env(
            &env,
            indexed_ledger_seq,
            indexed_ledger_timestamp,
            offset,
        )
    }
}

/// Feature-gated diagnostics entrypoint.
///
/// This entire `impl` block is only compiled when `--features diagnostics` is set.
/// The `get_protocol_diagnostics` entrypoint is completely absent from production
/// WASM builds: zero bytes, zero gas cost, and it does not appear in the ABI.
#[cfg(feature = "diagnostics")]
#[contractimpl]
impl QuickLendXContract {
    /// Return a rich diagnostic snapshot of internal protocol state.
    ///
    /// Read-only; no authentication required; no state mutations. This entrypoint
    /// is only compiled when the `diagnostics` Cargo feature is enabled — it is
    /// entirely absent from production WASM builds.
    pub fn get_protocol_diagnostics(env: Env) -> crate::diagnostics::ProtocolDiagnostics {
        crate::diagnostics::get_protocol_diagnostics(&env)
    }
}

#[cfg(all(test, not(feature = "diagnostics")))]
mod test_diagnostics_disabled {
    #[test]
    fn test_diagnostics_disabled_macro_branch_is_noop() {
        let env = soroban_sdk::Env::default();
        crate::qlx_log!(&env, "test", "must be compiled out");
        crate::qlx_log!(&env, "test", "must not format {}", 42);
        assert!(env.logs().all().is_empty());
    }

    #[test]
    fn test_diagnostics_feature_disabled_configuration_compiles() {
        assert!(!cfg!(feature = "diagnostics"));
        let env = soroban_sdk::Env::default();
        crate::qlx_log!(&env, "test", "disabled configuration");
        crate::qlx_log!(&env, "test", "disabled configuration {}", 42);
    }
}
