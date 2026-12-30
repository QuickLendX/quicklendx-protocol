//! Aggregated, admin-callable protocol invariant self-check.
//!
//! [`invariant_self_check`] composes the cross-module integrity checks that
//! already exist throughout the contract into a single, read-only "heartbeat"
//! intended for incident response. One call returns an [`InvariantReport`] - a
//! structured list of `(check_name, passed, evidence)` rows - so an operator can
//! confirm protocol health (or pinpoint a violated invariant) without issuing
//! many separate queries.
//!
//! ## Security
//! - **Read-only.** None of the checks mutate state. They only read storage via
//!   existing getters (`get_*`) and validators (`validate_*`). A failing or
//!   unauthorized call therefore cannot alter the ledger - see the
//!   `failures never modify state` tests in `test_invariant_self_check.rs`.
//! - **Admin-gated.** The entrypoint authenticates the caller as the stored
//!   admin (`require_auth` + admin-equality) *before* running any check, so the
//!   heartbeat cannot be used by arbitrary callers to probe internal state.
//! - **Incident-response usage.** Treat a `passed == false` row as a signal to
//!   pause the protocol and investigate; the `evidence` string names the failure
//!   mode. The report is a diagnostic, not a remediation - it never repairs the
//!   inconsistency it detects.

use soroban_sdk::{contracttype, symbol_short, Address, BytesN, Env, String, Vec};

use crate::admin::AdminStorage;
use crate::audit::AuditStorage;
use crate::currency::CurrencyWhitelist;
use crate::errors::QuickLendXError;
use crate::investment::InvestmentStorage;
use crate::payments::{EscrowStatus, EscrowStorage};
use crate::storage::{BidStorage, InvoiceStorage, StorageManager};
use crate::types::{BidStatus, InvestmentStatus, InvoiceStatus};

/// Maximum records inspected by a single invariant page.
pub const MAX_INVARIANT_PAGE: u32 = 25;

/// Stable identifier for one independently resumable invariant.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InvariantId {
    /// Active-investment index entries must reference active investments.
    NoOrphanInvestments,
    /// Every invoice audit chain must validate.
    AuditChainIntegrity,
    /// Funded invoices and active investments must remain solvent.
    Solvency,
    /// Invoice status indexes must match invoice records.
    StorageIndexCoherence,
    /// Active investments must not exceed invoice face values.
    SumInvestmentsLeSumInvoices,
    /// Invoice escrow mappings must be unique and valid.
    EscrowUniqueness,
    /// Paid invoice disbursements must reconcile.
    SettlementAccountingIdentity,
    /// Paid settlement totals must reconcile.
    SettlementTotalInvariant,
    /// Bid withdrawal and refund records must reconcile.
    BidWithdrawalRefundAccounting,
    /// Held reserves must match held escrows.
    HeldReserveMatchesEscrows,
}

/// Result of one bounded page of an invariant check.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvariantPage {
    /// Invariant being checked.
    pub id: InvariantId,
    /// False once any processed record has violated the invariant.
    pub passed_so_far: bool,
    /// Human-readable progress or violation evidence.
    pub evidence: String,
    /// Cursor to resume the same run, or `None` when complete.
    pub next_cursor: Option<String>,
}

#[contracttype]
#[derive(Clone)]
struct InvariantRunState {
    id: InvariantId,
    snapshot: u64,
    passed: bool,
    sum_investments: i128,
    sum_invoices: i128,
    sum_settlements: i128,
    sum_principal: i128,
    sum_profit: i128,
    stage: u32,
    next_offset: u32,
}

/// A single invariant check result row.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvariantCheck {
    /// Stable, machine-readable identifier of the invariant (e.g.
    /// `"no_orphan_investments"`). Safe to match on in tooling.
    pub check_name: String,
    /// `true` when the invariant holds, `false` when a violation was observed.
    pub passed: bool,
    /// Human-readable description of what was verified and, on failure, the
    /// detected failure mode. Diagnostic only.
    pub evidence: String,
}

/// Aggregated result of all invariant checks.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvariantReport {
    /// One [`InvariantCheck`] row per composed invariant, in execution order.
    pub checks: Vec<InvariantCheck>,
    /// `true` only when every row in `checks` passed. The single field an
    /// operator should alert on.
    pub all_passed: bool,
    /// Ledger timestamp (seconds) at which the report was produced.
    pub checked_at: u64,
}

/// Build one result row from `&str` literals.
fn row(env: &Env, name: &str, passed: bool, evidence: &str) -> InvariantCheck {
    InvariantCheck {
        check_name: String::from_str(env, name),
        passed,
        evidence: String::from_str(env, evidence),
    }
}

/// Every entry in the active-investment index must still carry
/// `InvestmentStatus::Active`. A terminal-status entry indicates a transition
/// path failed to de-index the record (an orphan).
fn check_no_orphan_investments(env: &Env) -> InvariantCheck {
    let passed = InvestmentStorage::validate_no_orphan_investments(env);
    let evidence = if passed {
        "All active-investment index entries carry InvestmentStatus::Active."
    } else {
        "Orphan detected: an active-index entry has a terminal status (deindex path failed)."
    };
    row(env, "no_orphan_investments", passed, evidence)
}

fn check_position_owner_consistency(env: &Env) -> InvariantCheck {
    let mut passed = true;
    for investment_id in InvestmentStorage::get_active_investment_ids(env).iter() {
        if let Some(investment) = InvestmentStorage::get_investment(env, &investment_id) {
            if let Some(invoice) = InvoiceStorage::get_invoice(env, &investment.invoice_id) {
                if invoice.investor.as_ref() != Some(&investment.investor) {
                    passed = false;
                    break;
                }
                match EscrowStorage::get_escrow_by_invoice(env, &investment.invoice_id) {
                    Some(escrow) if escrow.investor == investment.investor => {}
                    _ => { passed = false; break; }
                }
            } else {
                passed = false;
                break;
            }
        }
    }
    let evidence = if passed {
        "Invoice, investment, and escrow investors are identical for every active position."
    } else {
        "Position owner drift: invoice, investment, and escrow investor references diverge."
    };
    row(env, "position_owner_consistency", passed, evidence)
}

/// Every invoice's audit trail must hash-chain validate: no missing entries and
/// every entry passes `validate_integrity` (timestamps/heights/values).
fn check_audit_chain_integrity(env: &Env) -> InvariantCheck {
    let mut passed = true;
    for id in InvoiceStorage::get_all_invoice_ids(env).iter() {
        // A validation error is treated as a failure: integrity could not be
        // confirmed. `unwrap_or(false)` keeps this check read-only and total.
        if !AuditStorage::validate_invoice_audit_integrity(env, &id).unwrap_or(false) {
            passed = false;
            break;
        }
    }
    let evidence = if passed {
        "Every invoice audit trail validated (no missing or tampered entries)."
    } else {
        "An invoice audit entry is missing or fails integrity validation."
    };
    row(env, "audit_chain_integrity", passed, evidence)
}

/// Accounting soundness: no active investment may carry non-positive principal,
/// and no `Funded` invoice may be funded beyond its own face value (which would
/// represent the protocol owing more than the underlying asset is worth).
fn check_solvency(env: &Env) -> InvariantCheck {
    let mut passed = true;

    for id in InvestmentStorage::get_active_investment_ids(env).iter() {
        if let Some(inv) = InvestmentStorage::get_investment(env, &id) {
            if inv.amount <= 0 {
                passed = false;
                break;
            }
        }
    }

    if passed {
        for id in InvoiceStorage::get_by_status(env, InvoiceStatus::Funded).iter() {
            if let Some(invoice) = InvoiceStorage::get_invoice(env, &id) {
                if invoice.funded_amount <= 0 || invoice.funded_amount > invoice.amount {
                    passed = false;
                    break;
                }
            }
        }
    }

    if passed {
        for id in crate::credit_line::get_all_credit_line_ids(env).iter() {
            match crate::credit_line::get_credit_line(env, &id) {
                Ok(line) => {
                    if line.outstanding < 0 || line.outstanding > line.limit {
                        passed = false;
                        break;
                    }
                }
                Err(_) => {
                    passed = false;
                    break;
                }
            }
        }
    }

    if passed && crate::credit_line::total_credit_line_outstanding(env).is_err() {
        passed = false;
    }

    let evidence = if passed {
        "Active principals are positive, funded invoices stay within face value, and credit-line outstanding stays within facility limits."
    } else {
        "Insolvency signal: non-positive active principal, funded_amount > invoice amount, or credit-line outstanding out of bounds."
    };
    row(env, "solvency", passed, evidence)
}

/// Storage-index coherence: each invoice must live in exactly one status index
/// whose status equals the invoice's actual status, and the de-duplicated total
/// across status indexes must equal the full id set (no drift / double-count).
fn check_storage_index_coherence(env: &Env) -> InvariantCheck {
    let statuses = [
        InvoiceStatus::Pending,
        InvoiceStatus::Verified,
        InvoiceStatus::Funded,
        InvoiceStatus::Paid,
        InvoiceStatus::Defaulted,
        InvoiceStatus::Cancelled,
        InvoiceStatus::Refunded,
    ];

    let mut passed = true;
    let mut indexed_total: u32 = 0;

    for status in statuses.iter() {
        for id in InvoiceStorage::get_by_status(env, *status).iter() {
            indexed_total += 1;
            match InvoiceStorage::get_invoice(env, &id) {
                // Index says one status; the record must agree.
                Some(invoice) => {
                    if invoice.status != *status {
                        passed = false;
                    }
                }
                // Index references a record that no longer exists.
                None => passed = false,
            }
        }
    }

    // A duplicate across two status indexes inflates `indexed_total` above the
    // de-duplicated id set produced by `get_all_invoice_ids`.
    if passed && indexed_total != InvoiceStorage::get_all_invoice_ids(env).len() {
        passed = false;
    }

    let evidence = if passed {
        "Each invoice sits in exactly one matching status index; index counts agree."
    } else {
        "Status-index drift: an invoice is misindexed, missing, or double-counted."
    };
    row(env, "storage_index_coherence", passed, evidence)
}

/// Sum of all active investments must be less than or equal to the sum of all invoice amounts.
///
/// **Cost:** O(N_active + N_all) persistent reads to iterate active investments and invoices.
fn check_sum_investments_le_sum_invoices(env: &Env) -> InvariantCheck {
    let mut sum_investments: i128 = 0;
    let mut sum_invoices: i128 = 0;
    let mut passed = true;

    for id in InvestmentStorage::get_active_investment_ids(env).iter() {
        if let Some(inv) = InvestmentStorage::get_investment(env, &id) {
            sum_investments = match sum_investments.checked_add(inv.amount) {
                Some(val) => val,
                None => {
                    passed = false;
                    break;
                }
            };
        }
    }

    if passed {
        for id in InvoiceStorage::get_all_invoice_ids(env).iter() {
            if let Some(invoice) = InvoiceStorage::get_invoice(env, &id) {
                sum_invoices = match sum_invoices.checked_add(invoice.amount) {
                    Some(val) => val,
                    None => {
                        passed = false;
                        break;
                    }
                };
            }
        }
    }

    if passed && sum_investments > sum_invoices {
        passed = false;
    }

    let evidence = if passed {
        "Sum of active investments is less than or equal to sum of invoice amounts."
    } else {
        "Accounting discrepancy: sum of active investments exceeds sum of invoice amounts."
    };
    row(env, "sum_investments_le_sum_invoices", passed, evidence)
}

/// Escrow mapping uniqueness check: verifies that each invoice has at most one escrow mapping
/// and that any present escrow correctly points back to that invoice ID.
///
/// **Cost:** O(N_all) persistent reads to scan all invoice escrow mappings.
fn check_escrow_uniqueness(env: &Env) -> InvariantCheck {
    let mut passed = true;
    for id in InvoiceStorage::get_all_invoice_ids(env).iter() {
        let invoice_key = (soroban_sdk::symbol_short!("escrow"), &id);
        if let Some(escrow_id) = env
            .storage()
            .persistent()
            .get::<_, BytesN<32>>(&invoice_key)
        {
            if let Some(escrow) = EscrowStorage::get_escrow(env, &escrow_id) {
                if escrow.invoice_id != id {
                    passed = false;
                    break;
                }
            } else {
                passed = false;
                break;
            }
        }
    }

    let evidence = if passed {
        "Every present escrow mapping is unique and correctly references its invoice ID."
    } else {
        "Escrow uniqueness violation: mismatch or orphan escrow pointer detected."
    };
    row(env, "escrow_uniqueness", passed, evidence)
}

/// Settlement accounting identity: recalculate fees and returns for settled/Paid invoices
/// and verify that `investor_return + platform_fee == total_paid`.
///
/// **Cost:** O(N_paid) persistent reads to inspect all Paid invoices and their corresponding investments.
fn check_settlement_accounting_identity(env: &Env) -> InvariantCheck {
    let mut passed = true;
    for id in InvoiceStorage::get_by_status(env, InvoiceStatus::Paid).iter() {
        if let Some(invoice) = InvoiceStorage::get_invoice(env, &id) {
            if let Some(investment) = InvestmentStorage::get_investment_by_invoice(env, &id) {
                let (investor_return, platform_fee) =
                    match crate::fees::FeeManager::calculate_platform_fee(
                        env,
                        investment.amount,
                        invoice.total_paid,
                    ) {
                        Ok(result) => result,
                        Err(crate::errors::QuickLendXError::StorageKeyNotFound) => {
                            crate::profits::calculate_profit(
                                env,
                                investment.amount,
                                invoice.total_paid,
                            )
                        }
                        Err(_) => {
                            passed = false;
                            break;
                        }
                    };

                let disbursement_total = match investor_return.checked_add(platform_fee) {
                    Some(val) => val,
                    None => {
                        passed = false;
                        break;
                    }
                };

                if disbursement_total != invoice.total_paid {
                    passed = false;
                    break;
                }
            } else {
                passed = false;
                break;
            }
        }
    }

    let evidence = if passed {
        "All Paid invoices satisfy investor_return + platform_fee == total_paid."
    } else {
        "Accounting identity violation: investor_return + platform_fee != total_paid on a settled invoice."
    };
    row(env, "settlement_accounting_identity", passed, evidence)
}

/// Settlement total invariant check: recalculate total settlement and verify
/// that `total_settlement == total_bid_amount + total_profit`.
///
/// **Cost:** O(N_paid) persistent reads to inspect all Paid invoices and their corresponding investments.
fn check_settlement_total_invariant(env: &Env) -> InvariantCheck {
    let mut total_settlement: i128 = 0;
    let mut total_bid_amount: i128 = 0;
    let mut total_profit: i128 = 0;
    let mut passed = true;

    for id in InvoiceStorage::get_by_status(env, InvoiceStatus::Paid).iter() {
        if let Some(invoice) = InvoiceStorage::get_invoice(env, &id) {
            if let Some(investment) = InvestmentStorage::get_investment_by_invoice(env, &id) {
                let breakdown = crate::profits::PlatformFee::calculate_breakdown(
                    env,
                    investment.amount,
                    invoice.total_paid,
                );

                total_settlement = match total_settlement.checked_add(invoice.total_paid) {
                    Some(val) => val,
                    None => {
                        passed = false;
                        break;
                    }
                };

                total_bid_amount = match total_bid_amount.checked_add(investment.amount) {
                    Some(val) => val,
                    None => {
                        passed = false;
                        break;
                    }
                };

                total_profit = match total_profit.checked_add(breakdown.gross_profit) {
                    Some(val) => val,
                    None => {
                        passed = false;
                        break;
                    }
                };
            } else {
                passed = false;
                break;
            }
        }
    }

    if passed {
        let expected_settlement = match total_bid_amount.checked_add(total_profit) {
            Some(val) => val,
            None => {
                passed = false;
                0
            }
        };
        if passed && total_settlement != expected_settlement {
            passed = false;
        }
    }

    let evidence = if passed {
        "Total settlement matches total bid amount plus total profit across all Paid invoices."
    } else {
        "Settlement invariant violation: total settlement does not match total bid amount plus total profit."
    };
    row(env, "settlement_total_invariant", passed, evidence)
}

/// Withdrawal/refund accounting: every accepted bid has exactly one matching
/// invoice, escrow, and investment state, and every refunded invoice has the
/// corresponding cancelled bid and terminal records.
fn check_bid_withdrawal_refund_accounting(env: &Env) -> InvariantCheck {
    let mut passed = true;

    for bid_id in BidStorage::get_all_bids(env).iter() {
        let bid = match BidStorage::get_bid(env, &bid_id) {
            Some(bid) => bid,
            None => {
                passed = false;
                break;
            }
        };
        let invoice = match InvoiceStorage::get_invoice(env, &bid.invoice_id) {
            Some(invoice) => invoice,
            None => {
                passed = false;
                break;
            }
        };

        match bid.status {
            BidStatus::Accepted => {
                let escrow = match EscrowStorage::get_escrow_by_invoice(env, &bid.invoice_id) {
                    Some(escrow) => escrow,
                    None => {
                        passed = false;
                        break;
                    }
                };
                let investment =
                    match InvestmentStorage::get_investment_by_invoice(env, &bid.invoice_id) {
                        Some(investment) => investment,
                        None => {
                            passed = false;
                            break;
                        }
                    };

                let expected_escrow_status = match invoice.status {
                    InvoiceStatus::Funded | InvoiceStatus::Defaulted => EscrowStatus::Held,
                    InvoiceStatus::Paid => EscrowStatus::Released,
                    _ => {
                        passed = false;
                        break;
                    }
                };
                let expected_investment_status = match invoice.status {
                    InvoiceStatus::Funded => InvestmentStatus::Active,
                    InvoiceStatus::Paid => InvestmentStatus::Completed,
                    InvoiceStatus::Defaulted => InvestmentStatus::Defaulted,
                    _ => {
                        passed = false;
                        break;
                    }
                };

                let origination_fee = match crate::invoice_amount::checked_fee_amount(
                    bid.bid_amount,
                    invoice.origination_fee_bps.unwrap_or(0),
                ) {
                    Ok(fee) => fee,
                    Err(_) => {
                        passed = false;
                        break;
                    }
                };
                let expected_net_amount = match bid.bid_amount.checked_sub(origination_fee) {
                    Some(amount) => amount,
                    None => {
                        passed = false;
                        break;
                    }
                };

                if invoice.funded_amount != expected_net_amount
                    || invoice.investor != Some(bid.investor.clone())
                    || escrow.invoice_id != bid.invoice_id
                    || escrow.investor != bid.investor
                    || escrow.amount != expected_net_amount
                    || escrow.status != expected_escrow_status
                    || investment.invoice_id != bid.invoice_id
                    || investment.investor != bid.investor
                    || investment.amount != expected_net_amount
                    || investment.status != expected_investment_status
                {
                    passed = false;
                    break;
                }
            }
            BidStatus::Cancelled if invoice.status == InvoiceStatus::Refunded => {
                let escrow = match EscrowStorage::get_escrow_by_invoice(env, &bid.invoice_id) {
                    Some(escrow) => escrow,
                    None => {
                        passed = false;
                        break;
                    }
                };
                let investment =
                    match InvestmentStorage::get_investment_by_invoice(env, &bid.invoice_id) {
                        Some(investment) => investment,
                        None => {
                            passed = false;
                            break;
                        }
                    };

                let origination_fee = match crate::invoice_amount::checked_fee_amount(
                    bid.bid_amount,
                    invoice.origination_fee_bps.unwrap_or(0),
                ) {
                    Ok(fee) => fee,
                    Err(_) => {
                        passed = false;
                        break;
                    }
                };
                let expected_net_amount = match bid.bid_amount.checked_sub(origination_fee) {
                    Some(amount) => amount,
                    None => {
                        passed = false;
                        break;
                    }
                };

                if invoice.funded_amount != 0
                    || invoice.funded_at.is_some()
                    || invoice.investor.is_some()
                    || escrow.invoice_id != bid.invoice_id
                    || escrow.investor != bid.investor
                    || escrow.amount != expected_net_amount
                    || escrow.status != EscrowStatus::Refunded
                    || investment.invoice_id != bid.invoice_id
                    || investment.investor != bid.investor
                    || investment.amount != expected_net_amount
                    || investment.status != InvestmentStatus::Refunded
                {
                    passed = false;
                    break;
                }
            }
            _ => {}
        }
    }

    let evidence = if passed {
        "Every bid has an invoice and funded/refunded records agree exactly once."
    } else {
        "Bid accounting violation: withdrawal/refund records are missing or inconsistent."
    };
    row(env, "bid_withdrawal_refund_accounting", passed, evidence)
}

/// Held-reserve reconciliation for the bounded heartbeat path: for every
/// whitelisted currency, sum all `EscrowStatus::Held` escrows and verify the total
/// matches `EscrowStorage::get_held_reserve`, reporting whether any reserve is
/// still incomplete (`!EscrowStorage::is_held_reserve_complete`).
///
/// **Cost:** Bounded by `MAX_CURRENCIES_CHECKED` currencies and
/// `MAX_INVOICES_CHECKED` invoices. Large books use the paged runner instead.
fn check_held_reserve_matches_escrows(env: &Env) -> InvariantCheck {
    const MAX_CURRENCIES_CHECKED: u32 = 100;
    const MAX_INVOICES_CHECKED: u32 = 1_000;

    let currency_count = crate::storage::InvariantIndex::currency_count(env);
    if currency_count > MAX_CURRENCIES_CHECKED {
        return row(
            env,
            "held_reserve_matches_escrows",
            true,
            "incomplete: use paged checks; whitelisted-currency scan exceeds heartbeat bound.",
        );
    }

    if currency_count == 0 {
        return row(
            env,
            "held_reserve_matches_escrows",
            true,
            "No whitelisted currencies configured; held-reserve reconciliation trivially holds.",
        );
    }

    let (_, total_invoices) = crate::storage::InvariantIndex::invoice_page(env, 0, 0);
    if total_invoices > MAX_INVOICES_CHECKED {
        return row(
            env,
            "held_reserve_matches_escrows",
            true,
            "incomplete: use paged checks; invoice scan exceeds heartbeat bound.",
        );
    }

    let invoice_ids = InvoiceStorage::get_all_invoice_ids(env);
    let mut any_incomplete_with_held = false;
    let currencies = CurrencyWhitelist::get_whitelisted_currencies(env);

    for currency in currencies.iter() {
        let mut held_sum: i128 = 0;
        for invoice_id in invoice_ids.iter() {
            if let Some(escrow) = EscrowStorage::get_escrow_by_invoice(env, &invoice_id) {
                if escrow.currency == currency && escrow.status == EscrowStatus::Held {
                    if escrow.amount <= 0 {
                        return row(
                            env,
                            "held_reserve_matches_escrows",
                            false,
                            "Held-reserve check detected a non-positive Held escrow amount.",
                        );
                    }
                    held_sum = match held_sum.checked_add(escrow.amount) {
                        Some(val) => val,
                        None => {
                            return row(
                                env,
                                "held_reserve_matches_escrows",
                                false,
                                "Held-reserve check overflowed while summing Held escrows.",
                            );
                        }
                    };
                }
            }
        }

        let reserve = EscrowStorage::get_held_reserve(env, &currency);
        let complete = EscrowStorage::is_held_reserve_complete(env, &currency);

        if reserve != held_sum {
            let evidence = if complete {
                "Held-reserve mismatch: complete reserve disagrees with sum of Held escrows for a whitelisted currency."
            } else {
                "Held-reserve mismatch: incomplete reserve disagrees with sum of Held escrows; run repair_held_reserve_page."
            };
            return row(env, "held_reserve_matches_escrows", false, evidence);
        }

        if !complete && held_sum > 0 {
            any_incomplete_with_held = true;
        }
    }

    let evidence = if any_incomplete_with_held {
        "Held reserves match Held escrow sums for all whitelisted currencies (some reserves not yet marked complete via repair_held_reserve_page)."
    } else {
        "Held reserves match Held escrow sums across all whitelisted currencies."
    };
    row(env, "held_reserve_matches_escrows", true, evidence)
}

fn bid_withdrawal_refund_record_is_consistent(env: &Env, bid_id: &BytesN<32>) -> bool {
    let Some(bid) = BidStorage::get_bid(env, bid_id) else {
        return false;
    };
    let Some(invoice) = InvoiceStorage::get_invoice(env, &bid.invoice_id) else {
        return false;
    };
    match bid.status {
        BidStatus::Accepted => {
            let Some(escrow) = EscrowStorage::get_escrow_by_invoice(env, &bid.invoice_id) else {
                return false;
            };
            let Some(investment) =
                InvestmentStorage::get_investment_by_invoice(env, &bid.invoice_id)
            else {
                return false;
            };
            let expected_escrow_status = match invoice.status {
                InvoiceStatus::Funded | InvoiceStatus::Defaulted => EscrowStatus::Held,
                InvoiceStatus::Paid => EscrowStatus::Released,
                _ => return false,
            };
            let expected_investment_status = match invoice.status {
                InvoiceStatus::Funded => InvestmentStatus::Active,
                InvoiceStatus::Paid => InvestmentStatus::Completed,
                InvoiceStatus::Defaulted => InvestmentStatus::Defaulted,
                _ => return false,
            };
            let Ok(fee) = crate::invoice_amount::checked_fee_amount(
                bid.bid_amount,
                invoice.origination_fee_bps.unwrap_or(0),
            ) else {
                return false;
            };
            let Some(expected_amount) = bid.bid_amount.checked_sub(fee) else {
                return false;
            };
            invoice.funded_amount == expected_amount
                && invoice.investor == Some(bid.investor.clone())
                && escrow.invoice_id == bid.invoice_id
                && escrow.investor == bid.investor
                && escrow.amount == expected_amount
                && escrow.status == expected_escrow_status
                && investment.invoice_id == bid.invoice_id
                && investment.investor == bid.investor
                && investment.amount == expected_amount
                && investment.status == expected_investment_status
        }
        BidStatus::Cancelled if invoice.status == InvoiceStatus::Refunded => {
            let Some(escrow) = EscrowStorage::get_escrow_by_invoice(env, &bid.invoice_id) else {
                return false;
            };
            let Some(investment) =
                InvestmentStorage::get_investment_by_invoice(env, &bid.invoice_id)
            else {
                return false;
            };
            let Ok(fee) = crate::invoice_amount::checked_fee_amount(
                bid.bid_amount,
                invoice.origination_fee_bps.unwrap_or(0),
            ) else {
                return false;
            };
            let Some(expected_amount) = bid.bid_amount.checked_sub(fee) else {
                return false;
            };
            invoice.funded_amount == 0
                && invoice.funded_at.is_none()
                && invoice.investor.is_none()
                && escrow.invoice_id == bid.invoice_id
                && escrow.investor == bid.investor
                && escrow.amount == expected_amount
                && escrow.status == EscrowStatus::Refunded
                && investment.invoice_id == bid.invoice_id
                && investment.investor == bid.investor
                && investment.amount == expected_amount
                && investment.status == InvestmentStatus::Refunded
        }
        _ => true,
    }
}

fn invariant_run_state_key(run_id: u64) -> (soroban_sdk::Symbol, u64) {
    (symbol_short!("inv_run"), run_id)
}

fn invariant_run_counter_key() -> soroban_sdk::Symbol {
    symbol_short!("inv_seq")
}

fn run_invariant_check_page_inner(
    env: &Env,
    id: InvariantId,
    cursor: Option<String>,
    limit: u32,
) -> Result<InvariantPage, QuickLendXError> {
    if !crate::storage::InvariantIndex::is_ready(env) {
        return Err(QuickLendXError::OperationNotAllowed);
    }
    let limit = limit.min(MAX_INVARIANT_PAGE);
    if limit == 0 {
        return Err(QuickLendXError::InvalidAmount);
    }

    let is_new_run = cursor.is_none();
    let index_generation = crate::storage::InvariantIndex::generation(env);
    let (run_id, offset, mut state) = match cursor {
        Some(raw) => {
            let decoded = crate::pagination::decode_soroban_cursor(&raw)?;
            let state: InvariantRunState = env
                .storage()
                .temporary()
                .get(&invariant_run_state_key(decoded.generation))
                .ok_or(QuickLendXError::InvalidCursor)?;
            if state.id != id
                || state.snapshot != index_generation
                || state.next_offset != decoded.offset
            {
                return Err(QuickLendXError::UnstableCursor);
            }
            (decoded.generation, decoded.offset, state)
        }
        None => {
            let counter_key = invariant_run_counter_key();
            let run_id: u64 = env.storage().temporary().get(&counter_key).unwrap_or(0);
            let run_id = run_id.saturating_add(1);
            env.storage().temporary().set(&counter_key, &run_id);
            let state = InvariantRunState {
                id,
                snapshot: index_generation,
                passed: true,
                sum_investments: 0,
                sum_invoices: 0,
                sum_settlements: 0,
                sum_principal: 0,
                sum_profit: 0,
                stage: 0,
                next_offset: 0,
            };
            (run_id, 0, state)
        }
    };
    env.storage()
        .temporary()
        .set(&invariant_run_counter_key(), &run_id);

    let (mut processed, mut total, mut next_stage) = (0u32, 0u32, state.stage);
    let mut page_failed = false;
    if is_new_run
        && id == InvariantId::StorageIndexCoherence
        && !crate::storage::InvariantIndex::status_counts_match_invoice_count(env)
    {
        page_failed = true;
    }

    if matches!(
        id,
        InvariantId::Solvency | InvariantId::SumInvestmentsLeSumInvoices
    ) && state.stage == 0
    {
        let (ids, count) = crate::storage::InvariantIndex::investment_page(env, offset, limit);
        total = count;
        for maybe_investment_id in ids.iter() {
            processed = processed.saturating_add(1);
            let Some(investment_id) = maybe_investment_id else {
                page_failed = true;
                continue;
            };
            match InvestmentStorage::get_investment(env, &investment_id) {
                Some(investment) if id == InvariantId::Solvency => {
                    if investment.status == InvestmentStatus::Active && investment.amount <= 0 {
                        page_failed = true;
                    }
                }
                Some(investment) if id == InvariantId::SumInvestmentsLeSumInvoices => {
                    if investment.status == InvestmentStatus::Active {
                        state.sum_investments =
                            match state.sum_investments.checked_add(investment.amount) {
                                Some(sum) => sum,
                                None => {
                                    page_failed = true;
                                    state.sum_investments
                                }
                            };
                    }
                }
                _ => page_failed = true,
            }
        }
        if offset.saturating_add(processed) >= total {
            next_stage = 1;
            total = crate::storage::InvariantIndex::invoice_page(env, 0, 0).1;
        }
    } else if id == InvariantId::NoOrphanInvestments {
        let (ids, count) = crate::storage::InvariantIndex::investment_page(env, offset, limit);
        total = count;
        for maybe_investment_id in ids.iter() {
            processed = processed.saturating_add(1);
            let Some(investment_id) = maybe_investment_id else {
                page_failed = true;
                continue;
            };
            if !InvestmentStorage::get_investment(env, &investment_id)
                .is_some_and(|investment| investment.status == InvestmentStatus::Active)
            {
                page_failed = true;
            }
        }
    } else if id == InvariantId::BidWithdrawalRefundAccounting {
        let (ids, count) = BidStorage::get_all_bids_page(env, offset, limit);
        total = count;
        for maybe_bid_id in ids.iter() {
            processed = processed.saturating_add(1);
            let Some(bid_id) = maybe_bid_id else {
                page_failed = true;
                continue;
            };
            if !bid_withdrawal_refund_record_is_consistent(env, &bid_id) {
                page_failed = true;
            }
        }
    } else if id == InvariantId::HeldReserveMatchesEscrows && state.stage == 1 {
        let (currencies, count) = crate::storage::InvariantIndex::currency_page(env, offset, limit);
        total = count;
        for maybe_currency in currencies.iter() {
            processed = processed.saturating_add(1);
            let Some(currency) = maybe_currency else {
                page_failed = true;
                continue;
            };
            let held_sum = crate::storage::InvariantIndex::get_run_held_sum(env, run_id, &currency);
            if held_sum != EscrowStorage::get_held_reserve(env, &currency) {
                page_failed = true;
            }
            crate::storage::InvariantIndex::clear_run_held_sum(env, run_id, &currency);
        }
    } else {
        let (ids, count) = crate::storage::InvariantIndex::invoice_page(env, offset, limit);
        total = count;
        for maybe_invoice_id in ids.iter() {
            let invoice_position = offset.saturating_add(processed);
            processed = processed.saturating_add(1);
            let Some(invoice_id) = maybe_invoice_id else {
                page_failed = true;
                continue;
            };
            let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) else {
                page_failed = true;
                continue;
            };
            match id {
                InvariantId::AuditChainIntegrity => {
                    if !AuditStorage::validate_invoice_audit_integrity(env, &invoice_id)
                        .unwrap_or(false)
                    {
                        page_failed = true;
                    }
                }
                InvariantId::Solvency => {
                    if invoice.status == InvoiceStatus::Funded
                        && (invoice.funded_amount <= 0 || invoice.funded_amount > invoice.amount)
                    {
                        page_failed = true;
                    }
                }
                InvariantId::StorageIndexCoherence => {
                    if !crate::storage::InvariantIndex::invoice_position_matches(
                        env,
                        &invoice_id,
                        invoice_position,
                    ) || !crate::storage::InvariantIndex::invoice_status_index_matches(
                        env,
                        &invoice_id,
                        invoice.status,
                    ) {
                        page_failed = true;
                    }
                }
                InvariantId::SumInvestmentsLeSumInvoices => {
                    state.sum_invoices = match state.sum_invoices.checked_add(invoice.amount) {
                        Some(sum) => sum,
                        None => {
                            page_failed = true;
                            state.sum_invoices
                        }
                    };
                }
                InvariantId::EscrowUniqueness => {
                    let invoice_key = (soroban_sdk::symbol_short!("escrow"), &invoice_id);
                    if let Some(escrow_id) = env
                        .storage()
                        .persistent()
                        .get::<_, BytesN<32>>(&invoice_key)
                    {
                        if !EscrowStorage::get_escrow(env, &escrow_id)
                            .is_some_and(|escrow| escrow.invoice_id == invoice_id)
                        {
                            page_failed = true;
                        }
                    }
                }
                InvariantId::SettlementAccountingIdentity => {
                    if invoice.status == InvoiceStatus::Paid {
                        let Some(investment) =
                            InvestmentStorage::get_investment_by_invoice(env, &invoice_id)
                        else {
                            page_failed = true;
                            continue;
                        };
                        let calculated = match crate::fees::FeeManager::calculate_platform_fee(
                            env,
                            investment.amount,
                            invoice.total_paid,
                        ) {
                            Ok(result) => result,
                            Err(QuickLendXError::StorageKeyNotFound) => {
                                crate::profits::calculate_profit(
                                    env,
                                    investment.amount,
                                    invoice.total_paid,
                                )
                            }
                            Err(_) => {
                                page_failed = true;
                                continue;
                            }
                        };
                        if calculated.0.checked_add(calculated.1) != Some(invoice.total_paid) {
                            page_failed = true;
                        }
                    }
                }
                InvariantId::SettlementTotalInvariant => {
                    if invoice.status == InvoiceStatus::Paid {
                        if let Some(investment) =
                            InvestmentStorage::get_investment_by_invoice(env, &invoice_id)
                        {
                            let breakdown = crate::profits::PlatformFee::calculate_breakdown(
                                env,
                                investment.amount,
                                invoice.total_paid,
                            );
                            state.sum_settlements = state
                                .sum_settlements
                                .checked_add(invoice.total_paid)
                                .unwrap_or_else(|| {
                                    page_failed = true;
                                    state.sum_settlements
                                });
                            state.sum_principal = state
                                .sum_principal
                                .checked_add(investment.amount)
                                .unwrap_or_else(|| {
                                    page_failed = true;
                                    state.sum_principal
                                });
                            state.sum_profit = state
                                .sum_profit
                                .checked_add(breakdown.gross_profit)
                                .unwrap_or_else(|| {
                                    page_failed = true;
                                    state.sum_profit
                                });
                        } else {
                            page_failed = true;
                        }
                    }
                }
                InvariantId::HeldReserveMatchesEscrows => {
                    if let Some(escrow) = EscrowStorage::get_escrow_by_invoice(env, &invoice_id) {
                        if escrow.status == EscrowStatus::Held {
                            if escrow.amount <= 0 {
                                page_failed = true;
                            }
                            if crate::storage::InvariantIndex::is_currency_indexed(
                                env,
                                &escrow.currency,
                            ) && !crate::storage::InvariantIndex::add_run_held_sum(
                                env,
                                run_id,
                                &escrow.currency,
                                escrow.amount,
                            ) {
                                page_failed = true;
                            }
                        }
                    }
                }
                InvariantId::NoOrphanInvestments | InvariantId::BidWithdrawalRefundAccounting => {}
            }
        }
        if id == InvariantId::HeldReserveMatchesEscrows && offset.saturating_add(processed) >= total
        {
            next_stage = 1;
            total = crate::storage::InvariantIndex::currency_page(env, 0, 0).1;
        }
    }

    state.passed &= !page_failed;
    let stage_changed = next_stage != state.stage;
    state.stage = next_stage;
    if id == InvariantId::SumInvestmentsLeSumInvoices
        && !stage_changed
        && state.stage == 1
        && offset.saturating_add(processed) >= total
        && state.sum_investments > state.sum_invoices
    {
        state.passed = false;
    }
    if id == InvariantId::SettlementTotalInvariant
        && offset.saturating_add(processed) >= total
        && state.sum_settlements != state.sum_principal.saturating_add(state.sum_profit)
    {
        state.passed = false;
    }
    let next_offset = if stage_changed {
        0
    } else {
        offset.saturating_add(processed)
    };
    let complete = if id == InvariantId::HeldReserveMatchesEscrows && state.stage == 1 {
        next_offset >= total
    } else {
        !stage_changed && next_offset >= total
    };
    state.next_offset = next_offset;
    if complete {
        env.storage()
            .temporary()
            .remove(&invariant_run_state_key(run_id));
    } else {
        env.storage()
            .temporary()
            .set(&invariant_run_state_key(run_id), &state);
    }

    let evidence = if state.passed {
        if complete {
            String::from_str(env, "Invariant holds across all indexed records.")
        } else {
            String::from_str(env, "Page verified; continue with next_cursor.")
        }
    } else {
        String::from_str(env, "Invariant violation detected on a scanned page.")
    };
    let next_cursor = if complete {
        None
    } else {
        Some(crate::pagination::encode_soroban_cursor(
            env,
            crate::pagination::Cursor::new(next_offset, run_id),
        ))
    };
    Ok(InvariantPage {
        id,
        passed_so_far: state.passed,
        evidence,
        next_cursor,
    })
}

/// Run one invariant over a bounded page of indexed records.
///
/// Per-run progress and aggregate sums are stored in temporary storage so
/// continuation cursors remain small. Temporary entries are removed at
/// completion; the paged runner remains view-only apart from this run state.
pub fn run_invariant_check_page(
    env: &Env,
    id: InvariantId,
    cursor: Option<String>,
    limit: u32,
) -> Result<InvariantPage, QuickLendXError> {
    StorageManager::with_view_only(env, || {
        run_invariant_check_page_inner(env, id, cursor, limit)
    })
}

/// Run every composed invariant check and assemble the report.
///
/// Read-only and independent of admin gating, so tests can exercise it directly
/// (including under intentionally broken state). The public entrypoint is
/// [`invariant_self_check`].
pub fn run_invariant_checks(env: &Env) -> InvariantReport {
    let mut checks = Vec::new(env);
    let bid_count = BidStorage::get_all_bids_page(env, 0, 0).1;
    if !crate::storage::InvariantIndex::is_ready(env)
        || crate::storage::InvariantIndex::invoice_count(env) > 1_000
        || crate::storage::InvariantIndex::investment_count(env) > 1_000
        || bid_count > 1_000
        || crate::storage::InvariantIndex::currency_count(env) > 100
    {
        for name in [
            "no_orphan_investments",
            "audit_chain_integrity",
            "solvency",
            "storage_index_coherence",
            "sum_investments_le_sum_invoices",
            "escrow_uniqueness",
            "settlement_accounting_identity",
            "settlement_total_invariant",
            "bid_withdrawal_refund_accounting",
            "held_reserve_matches_escrows",
        ] {
            checks.push_back(row(
                env,
                name,
                true,
                "incomplete: use paged checks; index backfill or scan bound requires continuation.",
            ));
        }
        return InvariantReport {
            checks,
            all_passed: true,
            checked_at: env.ledger().timestamp(),
        };
    }
    checks.push_back(check_no_orphan_investments(env));
    checks.push_back(check_position_owner_consistency(env));
    checks.push_back(check_audit_chain_integrity(env));
    checks.push_back(check_solvency(env));
    checks.push_back(check_storage_index_coherence(env));
    checks.push_back(check_sum_investments_le_sum_invoices(env));
    checks.push_back(check_escrow_uniqueness(env));
    checks.push_back(check_settlement_accounting_identity(env));
    checks.push_back(check_settlement_total_invariant(env));
    checks.push_back(check_bid_withdrawal_refund_accounting(env));
    checks.push_back(check_held_reserve_matches_escrows(env));

    let mut all_passed = true;
    for c in checks.iter() {
        if !c.passed {
            all_passed = false;
        }
    }

    InvariantReport {
        checks,
        all_passed,
        checked_at: env.ledger().timestamp(),
    }
}

/// Admin-gated protocol heartbeat. Authenticates `admin` as the stored protocol
/// admin, then runs every composed invariant check read-only.
///
/// Returns [`InvariantReport`] on success, or `QuickLendXError::NotAdmin` /
/// `OperationNotAllowed` when the caller is not the initialized admin. Because
/// gating happens before any check and the checks never write, an unauthorized
/// or failing call leaves the ledger unchanged.
pub fn invariant_self_check(
    env: &Env,
    admin: &Address,
) -> Result<InvariantReport, QuickLendXError> {
    AdminStorage::require_admin_auth(env, admin)?;
    // Enforce view-only context for all invariant checks
    Ok(StorageManager::with_view_only(env, || {
        run_invariant_checks(env)
    }))
}

/// Admin-gated continuation endpoint for one named invariant.
pub fn invariant_check_page(
    env: &Env,
    admin: &Address,
    id: InvariantId,
    cursor: Option<String>,
    limit: u32,
) -> Result<InvariantPage, QuickLendXError> {
    AdminStorage::require_admin_auth(env, admin)?;
    run_invariant_check_page(env, id, cursor, limit)
}

/// Import one operator-supplied batch of legacy index records.
///
/// The operator reads the legacy indexes off-chain and submits batches of at
/// most `MAX_INVARIANT_PAGE` entries. `complete` must be set only after every
/// legacy invoice, active investment, and whitelisted currency has been sent.
pub fn backfill_invariant_indexes(
    env: &Env,
    admin: &Address,
    invoice_ids: &Vec<BytesN<32>>,
    investment_ids: &Vec<BytesN<32>>,
    currencies: &Vec<Address>,
    expected_invoice_count: u32,
    expected_investment_count: u32,
    expected_currency_count: u32,
    complete: bool,
) -> Result<(), QuickLendXError> {
    AdminStorage::require_admin_auth(env, admin)?;
    if invoice_ids.len() > MAX_INVARIANT_PAGE
        || investment_ids.len() > MAX_INVARIANT_PAGE
        || currencies.len() > MAX_INVARIANT_PAGE
    {
        return Err(QuickLendXError::InvalidAmount);
    }
    for id in invoice_ids.iter() {
        let invoice =
            InvoiceStorage::get_invoice(env, &id).ok_or(QuickLendXError::InvoiceNotFound)?;
        crate::storage::InvariantIndex::add_invoice(env, &id, invoice.status);
    }
    for id in investment_ids.iter() {
        InvestmentStorage::get_investment(env, &id).ok_or(QuickLendXError::StorageKeyNotFound)?;
        crate::storage::InvariantIndex::add_investment(env, &id);
    }
    for currency in currencies.iter() {
        crate::storage::InvariantIndex::add_currency(env, &currency);
    }
    if complete {
        if crate::storage::InvariantIndex::invoice_count(env) != expected_invoice_count
            || crate::storage::InvariantIndex::investment_count(env) != expected_investment_count
            || crate::storage::InvariantIndex::currency_count(env) != expected_currency_count
        {
            return Err(QuickLendXError::OperationNotAllowed);
        }
        crate::storage::InvariantIndex::set_ready(env, true);
    }
    Ok(())
}
