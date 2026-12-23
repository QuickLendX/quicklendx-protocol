#![allow(deprecated)]

use crate::types::RecoveryStatus;
use soroban_sdk::{contractevent, Address, BytesN, Env, String};

/// Emitted when a late business repayment is applied to a defaulted invoice.
///
/// Topic: `recovery_recorded`
#[derive(Debug, PartialEq)]
#[contractevent]
pub struct RecoveryRecorded {
    pub invoice_id: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub insurer_amount: i128,
    pub investor_amount: i128,
    pub total_recovered: i128,
    pub status: RecoveryStatus,
    pub transaction_id: String,
    pub timestamp: u64,
}

/// Emitted when an admin closes recovery and writes off the unrecovered remainder.
///
/// Topic: `recovery_closed`
#[derive(Debug, PartialEq)]
#[contractevent]
pub struct RecoveryClosed {
    pub invoice_id: BytesN<32>,
    pub admin: Address,
    pub total_recovered: i128,
    pub written_off: i128,
    pub timestamp: u64,
}

#[allow(clippy::too_many_arguments)]
pub fn emit_recovery_recorded(
    env: &Env,
    invoice_id: &BytesN<32>,
    payer: &Address,
    amount: i128,
    insurer_amount: i128,
    investor_amount: i128,
    total_recovered: i128,
    status: RecoveryStatus,
    transaction_id: &String,
) {
    RecoveryRecorded {
        invoice_id: invoice_id.clone(),
        payer: payer.clone(),
        amount,
        insurer_amount,
        investor_amount,
        total_recovered,
        status,
        transaction_id: transaction_id.clone(),
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);
}

pub fn emit_recovery_closed(
    env: &Env,
    invoice_id: &BytesN<32>,
    admin: &Address,
    total_recovered: i128,
    written_off: i128,
    timestamp: u64,
) {
    RecoveryClosed {
        invoice_id: invoice_id.clone(),
        admin: admin.clone(),
        total_recovered,
        written_off,
        timestamp,
    }
    .publish(env);
}
