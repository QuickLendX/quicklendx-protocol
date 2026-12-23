//! Post-default recovery ledger.
//!
//! A defaulted invoice and its investment remain terminal (`Defaulted`). Late
//! business repayments are recorded in a separate [`RecoveryLedger`] and routed
//! through a subrogation waterfall:
//!
//! 1. Insurance providers that already paid a default claim, up to each claim.
//! 2. The investor, up to principal plus contractual return.
//!
//! Fee policy: recoveries carry **no platform fee** (`fee_bps = 0`). Every
//! recovered unit passes to an insurer or the investor; the platform fee
//! configured in `src/fees.rs` applies only to ordinary settlement.

use crate::admin::AdminStorage;
use crate::errors::QuickLendXError;
use crate::events::{emit_recovery_closed, emit_recovery_recorded};
use crate::investment::InvestmentStorage;
use crate::payments::transfer_funds;
use crate::storage::{extend_persistent_ttl, persistent_get, persistent_set, InvoiceStorage};
use crate::types::{
    InsurerRecoveryClaim, Investment, Invoice, InvoiceStatus, RecoveryLedger, RecoveryStatus,
};
use soroban_sdk::{contracttype, Address, BytesN, Env, String, Vec};

#[contracttype]
#[derive(Clone, Eq, PartialEq)]
enum RecoveryDataKey {
    Ledger(BytesN<32>),
    Nonce(BytesN<32>, String),
}

/// Pure result of applying one recovery payment to the waterfall.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryWaterfall {
    /// Amount actually applied after capping at the remaining recoverable total.
    pub applied_amount: i128,
    /// Per-provider subrogation transfers, in claim priority order.
    pub insurer_payments: Vec<(Address, i128)>,
    /// Amount routed to the investor.
    pub investor_amount: i128,
}

/// Apply `requested_amount` to the recovery waterfall.
///
/// This function only computes from its arguments (`env` is used solely to
/// allocate the output vector); it never reads or writes contract storage. It
/// caps the request at `investor_remaining + sum(insurer_remaining)` and
/// preserves `applied_amount == sum(insurer_payments) + investor_amount`.
pub fn allocate_recovery(
    env: &Env,
    requested_amount: i128,
    insurer_remaining: &Vec<(Address, i128)>,
    investor_remaining: i128,
) -> Result<RecoveryWaterfall, QuickLendXError> {
    if requested_amount <= 0 || investor_remaining < 0 {
        return Err(QuickLendXError::InvalidAmount);
    }

    let mut insurer_total = 0i128;
    for (_, remaining) in insurer_remaining.iter() {
        if remaining < 0 {
            return Err(QuickLendXError::InvalidAmount);
        }
        insurer_total = insurer_total
            .checked_add(remaining)
            .ok_or(QuickLendXError::ArithmeticOverflow)?;
    }
    let total_remaining = insurer_total
        .checked_add(investor_remaining)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    if total_remaining <= 0 {
        return Err(QuickLendXError::InvalidStatus);
    }

    let applied_amount = requested_amount.min(total_remaining);
    let mut left = applied_amount;
    let mut insurer_payments = Vec::new(env);
    let mut paid_to_insurers = 0i128;
    for (provider, remaining) in insurer_remaining.iter() {
        if left <= 0 {
            break;
        }
        let paid = left.min(remaining);
        if paid > 0 {
            insurer_payments.push_back((provider, paid));
            paid_to_insurers = paid_to_insurers
                .checked_add(paid)
                .ok_or(QuickLendXError::ArithmeticOverflow)?;
            left -= paid;
        }
    }
    let investor_amount = left.min(investor_remaining);
    if paid_to_insurers
        .checked_add(investor_amount)
        .ok_or(QuickLendXError::ArithmeticOverflow)?
        != applied_amount
    {
        return Err(QuickLendXError::InvalidAmount);
    }
    Ok(RecoveryWaterfall {
        applied_amount,
        insurer_payments,
        investor_amount,
    })
}

/// Build an empty recovery ledger from a defaulted invoice and its investment.
fn build_ledger(
    env: &Env,
    invoice: &Invoice,
    investment: &Investment,
    timestamp: u64,
) -> Result<RecoveryLedger, QuickLendXError> {
    let investor_claim_cap = if invoice.amount >= investment.amount {
        invoice.amount
    } else {
        investment.amount
    };
    let mut insurer_claims = Vec::new(env);
    let mut insurer_claim_total = 0i128;
    for coverage in investment.insurance.iter() {
        // `process_all_insurance_claims` deactivates every policy it pays.
        if !coverage.active && coverage.coverage_amount > 0 {
            insurer_claim_total = insurer_claim_total
                .checked_add(coverage.coverage_amount)
                .ok_or(QuickLendXError::ArithmeticOverflow)?;
            insurer_claims.push_back(InsurerRecoveryClaim {
                provider: coverage.provider,
                claim_amount: coverage.coverage_amount,
                recovered_amount: 0,
            });
        }
    }
    let total_recoverable = investor_claim_cap
        .checked_add(insurer_claim_total)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    Ok(RecoveryLedger {
        invoice_id: invoice.id.clone(),
        status: RecoveryStatus::None,
        total_recovered: 0,
        total_insurer_recovered: 0,
        total_investor_recovered: 0,
        insurer_claim_total,
        investor_claim_cap,
        total_recoverable,
        insurer_claims,
        payment_count: 0,
        written_off: 0,
        closed_at: None,
        updated_at: timestamp,
    })
}

fn store_ledger(env: &Env, ledger: &RecoveryLedger) {
    persistent_set(
        env,
        &RecoveryDataKey::Ledger(ledger.invoice_id.clone()),
        ledger,
    );
}

/// Create and persist the recovery ledger during the default transition.
pub(crate) fn initialize_recovery_ledger(
    env: &Env,
    invoice: &Invoice,
    investment: &Investment,
) -> Result<RecoveryLedger, QuickLendXError> {
    let ledger = build_ledger(env, invoice, investment, env.ledger().timestamp())?;
    store_ledger(env, &ledger);
    Ok(ledger)
}

/// Read the recovery ledger for an invoice, if one exists.
pub fn get_recovery_ledger(env: &Env, invoice_id: &BytesN<32>) -> Option<RecoveryLedger> {
    persistent_get(env, &RecoveryDataKey::Ledger(invoice_id.clone()))
}

fn load_or_build_ledger(
    env: &Env,
    invoice: &Invoice,
    investment: &Investment,
) -> Result<RecoveryLedger, QuickLendXError> {
    match get_recovery_ledger(env, &invoice.id) {
        Some(ledger) => Ok(ledger),
        None => build_ledger(env, invoice, investment, env.ledger().timestamp()),
    }
}

/// Record a late business repayment against a defaulted invoice.
///
/// `payer` must be the invoice business or the protocol admin. A replayed
/// `transaction_id` is rejected with `DuplicateNonce` before any state changes.
pub fn record_default_recovery(
    env: &Env,
    invoice_id: &BytesN<32>,
    payer: &Address,
    amount: i128,
    transaction_id: String,
) -> Result<(), QuickLendXError> {
    if amount <= 0 {
        return Err(QuickLendXError::InvalidAmount);
    }

    let invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    if invoice.status != InvoiceStatus::Defaulted {
        return Err(QuickLendXError::InvalidStatus);
    }

    if InvoiceStorage::is_frozen(env, invoice_id) {
        InvoiceStorage::require_lock_within_time_limit(env, invoice_id)?;
        return Err(QuickLendXError::InvoiceFrozen);
    }

    payer.require_auth();
    if *payer != invoice.business {
        AdminStorage::require_admin(env, payer)?;
    }

    crate::verification::validate_transaction_hash(env, &transaction_id)?;

    let nonce_key = RecoveryDataKey::Nonce(invoice_id.clone(), transaction_id.clone());
    let seen: bool = env.storage().persistent().get(&nonce_key).unwrap_or(false);
    if seen {
        return Err(QuickLendXError::DuplicateNonce);
    }

    let investment = InvestmentStorage::get_investment_by_invoice(env, invoice_id)
        .ok_or(QuickLendXError::InvoiceNotFunded)?;
    let mut ledger = load_or_build_ledger(env, &invoice, &investment)?;

    if matches!(ledger.status, RecoveryStatus::Full | RecoveryStatus::Closed) {
        return Err(QuickLendXError::InvalidStatus);
    }

    let mut insurer_remaining = Vec::new(env);
    for claim in ledger.insurer_claims.iter() {
        let remaining = claim
            .claim_amount
            .checked_sub(claim.recovered_amount)
            .ok_or(QuickLendXError::ArithmeticOverflow)?;
        insurer_remaining.push_back((claim.provider.clone(), remaining));
    }
    let investor_remaining = ledger
        .investor_claim_cap
        .checked_sub(ledger.total_investor_recovered)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;

    let waterfall = allocate_recovery(env, amount, &insurer_remaining, investor_remaining)?;
    let applied_amount = waterfall.applied_amount;
    if applied_amount <= 0 {
        return Err(QuickLendXError::InvalidStatus);
    }

    // Update insurer claim records with the subrogation slice.
    let mut insurers_total = 0i128;
    for (provider, paid) in waterfall.insurer_payments.iter() {
        insurers_total = insurers_total
            .checked_add(paid)
            .ok_or(QuickLendXError::ArithmeticOverflow)?;
        for idx in 0..ledger.insurer_claims.len() {
            if let Some(mut claim) = ledger.insurer_claims.get(idx) {
                if claim.provider == provider {
                    claim.recovered_amount = claim
                        .recovered_amount
                        .checked_add(paid)
                        .ok_or(QuickLendXError::ArithmeticOverflow)?;
                    ledger.insurer_claims.set(idx, claim);
                    break;
                }
            }
        }
    }

    let total_recovered = ledger
        .total_recovered
        .checked_add(applied_amount)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    let total_insurer_recovered = ledger
        .total_insurer_recovered
        .checked_add(insurers_total)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    let total_investor_recovered = ledger
        .total_investor_recovered
        .checked_add(waterfall.investor_amount)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;

    // Conservation: applied == insurer slice + investor slice.
    if insurers_total
        .checked_add(waterfall.investor_amount)
        .ok_or(QuickLendXError::ArithmeticOverflow)?
        != applied_amount
        || total_insurer_recovered
            .checked_add(total_investor_recovered)
            .ok_or(QuickLendXError::ArithmeticOverflow)?
            != total_recovered
    {
        return Err(QuickLendXError::InvalidAmount);
    }
    if total_recovered > ledger.total_recoverable {
        return Err(QuickLendXError::InvalidAmount);
    }

    let timestamp = env.ledger().timestamp();
    ledger.total_recovered = total_recovered;
    ledger.total_insurer_recovered = total_insurer_recovered;
    ledger.total_investor_recovered = total_investor_recovered;
    ledger.payment_count = ledger
        .payment_count
        .checked_add(1)
        .ok_or(QuickLendXError::StorageError)?;
    ledger.updated_at = timestamp;
    ledger.status = if total_recovered == ledger.total_recoverable {
        RecoveryStatus::Full
    } else {
        RecoveryStatus::Partial
    };

    // Effects before interactions.
    env.storage().persistent().set(&nonce_key, &true);
    extend_persistent_ttl(env, &nonce_key);
    store_ledger(env, &ledger);

    for (provider, paid) in waterfall.insurer_payments.iter() {
        transfer_funds(env, &invoice.currency, payer, &provider, paid)?;
    }
    if waterfall.investor_amount > 0 {
        let investor = invoice
            .investor
            .clone()
            .ok_or(QuickLendXError::NotInvestor)?;
        transfer_funds(
            env,
            &invoice.currency,
            payer,
            &investor,
            waterfall.investor_amount,
        )?;
    }

    emit_recovery_recorded(
        env,
        &invoice.id,
        payer,
        applied_amount,
        insurers_total,
        waterfall.investor_amount,
        total_recovered,
        ledger.status,
        &transaction_id,
    );
    let _ = crate::notifications::NotificationSystem::notify_recovery_recorded(
        env,
        &invoice,
        applied_amount,
    );
    Ok(())
}

/// Admin-only close of a defaulted invoice's recovery, writing off the remainder.
pub fn close_recovery(env: &Env, invoice_id: &BytesN<32>) -> Result<(), QuickLendXError> {
    let admin = AdminStorage::require_current_admin(env)?;
    let invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    if invoice.status != InvoiceStatus::Defaulted {
        return Err(QuickLendXError::InvalidStatus);
    }

    let investment = InvestmentStorage::get_investment_by_invoice(env, invoice_id)
        .ok_or(QuickLendXError::InvoiceNotFunded)?;
    let mut ledger = load_or_build_ledger(env, &invoice, &investment)?;
    if matches!(ledger.status, RecoveryStatus::Closed | RecoveryStatus::Full) {
        return Err(QuickLendXError::InvalidStatus);
    }

    let written_off = ledger
        .total_recoverable
        .checked_sub(ledger.total_recovered)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    let timestamp = env.ledger().timestamp();
    ledger.status = RecoveryStatus::Closed;
    ledger.written_off = written_off;
    ledger.closed_at = Some(timestamp);
    ledger.updated_at = timestamp;
    store_ledger(env, &ledger);

    emit_recovery_closed(
        env,
        &invoice.id,
        &admin,
        ledger.total_recovered,
        written_off,
        timestamp,
    );
    let _ = crate::notifications::NotificationSystem::notify_recovery_closed(
        env,
        &invoice,
        written_off,
    );
    Ok(())
}
