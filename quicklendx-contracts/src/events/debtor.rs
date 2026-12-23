#![allow(deprecated)]

use soroban_sdk::{contractevent, Address, BytesN, Env, String};

/// Emitted when a business nominates (or replaces) the debtor for an invoice.
#[derive(Debug, PartialEq)]
#[contractevent]
pub struct DebtorNominated {
    pub invoice_id: BytesN<32>,
    pub business: Address,
    pub debtor: Address,
    pub timestamp: u64,
}

/// Emitted when the nominated debtor acknowledges the invoice terms.
#[derive(Debug, PartialEq)]
#[contractevent]
pub struct InvoiceAcknowledged {
    pub invoice_id: BytesN<32>,
    pub debtor: Address,
    pub amount: i128,
    pub due_date: u64,
    pub timestamp: u64,
}

/// Emitted when a payment is made by the acknowledged debtor rather than the business.
#[derive(Debug, PartialEq)]
#[contractevent]
pub struct DebtorPayment {
    pub invoice_id: BytesN<32>,
    pub debtor: Address,
    pub amount: i128,
    pub total_paid: i128,
    pub transaction_id: String,
    pub timestamp: u64,
}

pub fn emit_debtor_nominated(
    env: &Env,
    invoice_id: &BytesN<32>,
    business: &Address,
    debtor: &Address,
) {
    DebtorNominated {
        invoice_id: invoice_id.clone(),
        business: business.clone(),
        debtor: debtor.clone(),
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);
}

pub fn emit_invoice_acknowledged(
    env: &Env,
    invoice_id: &BytesN<32>,
    debtor: &Address,
    amount: i128,
    due_date: u64,
) {
    InvoiceAcknowledged {
        invoice_id: invoice_id.clone(),
        debtor: debtor.clone(),
        amount,
        due_date,
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);
}

pub fn emit_debtor_payment(
    env: &Env,
    invoice_id: &BytesN<32>,
    debtor: &Address,
    amount: i128,
    total_paid: i128,
    transaction_id: String,
) {
    DebtorPayment {
        invoice_id: invoice_id.clone(),
        debtor: debtor.clone(),
        amount,
        total_paid,
        transaction_id,
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);
}
