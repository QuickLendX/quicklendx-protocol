//! Debtor nomination and on-chain invoice acknowledgement.
//!
//! A business may nominate an optional debtor address while an invoice is
//! `Pending` or `Verified`. The debtor then acknowledges the exact invoice
//! terms (`amount`, `currency`, `due_date`) on-chain. Any later change to the
//! amount or due date invalidates that acknowledgement.

use soroban_sdk::{Address, Bytes, BytesN, Env};

use crate::errors::QuickLendXError;
use crate::events::{
    emit_debtor_nominated, emit_invoice_acknowledged,
};
use crate::storage::InvoiceStorage;
use crate::types::{Invoice, InvoiceStatus};

const DEBTOR_ACK_DOMAIN: &[u8] = b"qlx_debtor_ack_v1";

/// Compute the acknowledgement hash for the given invoice terms.
pub fn acknowledgement_hash(
    env: &Env,
    amount: i128,
    currency: &Address,
    due_date: u64,
) -> BytesN<32> {
    let mut preimage = Bytes::new(env);
    preimage.append(&Bytes::from_slice(env, DEBTOR_ACK_DOMAIN));
    preimage.extend_from_array(&amount.to_be_bytes());
    preimage.append(&currency.to_string().to_bytes());
    preimage.extend_from_array(&due_date.to_be_bytes());
    env.crypto().sha256(&preimage).into()
}

/// Compute the acknowledgement hash for an invoice's current terms.
pub fn invoice_acknowledgement_hash(env: &Env, invoice: &Invoice) -> BytesN<32> {
    acknowledgement_hash(env, invoice.amount, &invoice.currency, invoice.due_date)
}

/// Returns `true` when `payer` is the invoice's acknowledged debtor under the
/// invoice's current terms. If the amount or due date changed after the
/// acknowledgement, the stored hash no longer matches and this returns `false`.
pub fn is_acknowledged_debtor(env: &Env, invoice: &Invoice, payer: &Address) -> bool {
    match (&invoice.debtor, &invoice.debtor_ack_hash) {
        (Some(debtor), Some(stored_hash)) if invoice.debtor_acknowledged_at.is_some() => {
            *debtor == *payer && *stored_hash == invoice_acknowledgement_hash(env, invoice)
        }
        _ => false,
    }
}

/// Returns `true` when `payer` may repay this invoice: the business owner or
/// the acknowledged debtor.
pub fn is_authorized_payer(env: &Env, invoice: &Invoice, payer: &Address) -> bool {
    *payer == invoice.business || is_acknowledged_debtor(env, invoice, payer)
}

fn require_pre_funding_status(invoice: &Invoice) -> Result<(), QuickLendXError> {
    match invoice.status {
        InvoiceStatus::Pending | InvoiceStatus::Verified => Ok(()),
        _ => Err(QuickLendXError::InvalidStatus),
    }
}

/// Nominate (or replace) the debtor address on a `Pending` or `Verified` invoice.
///
/// Requires authorization from the invoice's business owner. Changing the
/// nominated debtor clears any previous acknowledgement.
pub fn nominate_debtor(
    env: &Env,
    invoice_id: &BytesN<32>,
    debtor: Address,
) -> Result<(), QuickLendXError> {
    let mut invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    invoice.business.require_auth();
    require_pre_funding_status(&invoice)?;

    let changed = invoice.debtor.as_ref() != Some(&debtor);
    invoice.debtor = Some(debtor.clone());
    if changed {
        invoice.clear_debtor_acknowledgement();
    }

    InvoiceStorage::update_invoice(env, &invoice);
    emit_debtor_nominated(env, invoice_id, &invoice.business, &debtor);
    Ok(())
}

/// Acknowledge the invoice's exact amount and due date as the nominated debtor.
///
/// Requires authorization from the nominated debtor. Rejects mismatched
/// expected terms so the acknowledgement is always bound to what the debtor
/// actually observed off-chain.
pub fn acknowledge_invoice(
    env: &Env,
    invoice_id: &BytesN<32>,
    expected_amount: i128,
    expected_due_date: u64,
) -> Result<(), QuickLendXError> {
    let mut invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    let debtor = invoice
        .debtor
        .clone()
        .ok_or(QuickLendXError::InvalidStatus)?;
    debtor.require_auth();
    require_pre_funding_status(&invoice)?;

    if expected_amount != invoice.amount {
        return Err(QuickLendXError::InvalidAmount);
    }
    if expected_due_date != invoice.due_date {
        return Err(QuickLendXError::InvoiceDueDateInvalid);
    }

    let acknowledged_at = env.ledger().timestamp();
    let hash = invoice_acknowledgement_hash(env, &invoice);
    invoice.debtor_acknowledged_at = Some(acknowledged_at);
    invoice.debtor_ack_hash = Some(hash);

    InvoiceStorage::update_invoice(env, &invoice);
    emit_invoice_acknowledged(
        env,
        invoice_id,
        &debtor,
        invoice.amount,
        invoice.due_date,
    );
    Ok(())
}

/// Revoke the debtor nomination and clear any acknowledgement.
///
/// Requires authorization from the invoice's business owner and is only
/// permitted before the invoice is funded.
pub fn revoke_debtor_nomination(
    env: &Env,
    invoice_id: &BytesN<32>,
) -> Result<(), QuickLendXError> {
    let mut invoice =
        InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
    invoice.business.require_auth();
    require_pre_funding_status(&invoice)?;

    invoice.debtor = None;
    invoice.clear_debtor_acknowledgement();
    InvoiceStorage::update_invoice(env, &invoice);
    Ok(())
}
