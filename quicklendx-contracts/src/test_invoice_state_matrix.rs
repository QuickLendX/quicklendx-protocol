#![cfg(test)]

use crate::errors::QuickLendXError;
use crate::invoice::{Invoice, InvoiceCategory, InvoiceStatus};
use crate::QuickLendXContract;
use soroban_sdk::{testutils::Address as _, Address, Env, String, Vec};

fn make_invoice(env: &Env, contract_id: &Address, business: &Address) -> Invoice {
    env.as_contract(contract_id, || {
        Invoice::new(
            env,
            business.clone(),
            1_000,
            Address::generate(env),
            env.ledger().timestamp() + 86_400,
            String::from_str(env, "Lifecycle state"),
            InvoiceCategory::Services,
            Vec::new(env),
        )
        .unwrap()
    })
}

#[test]
fn cancellation_is_allowed_only_before_funding() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let business = Address::generate(&env);

    let mut pending = make_invoice(&env, &contract_id, &business);
    pending.cancel(&env, business.clone()).unwrap();
    assert_eq!(pending.status, InvoiceStatus::Cancelled);

    let mut verified = make_invoice(&env, &contract_id, &business);
    verified.verify(&env, Address::generate(&env));
    verified.cancel(&env, business.clone()).unwrap();
    assert_eq!(verified.status, InvoiceStatus::Cancelled);

    let mut funded = make_invoice(&env, &contract_id, &business);
    funded.verify(&env, Address::generate(&env));
    funded.mark_as_funded(&env, Address::generate(&env), 1_000, 10);
    assert_eq!(
        funded.cancel(&env, business),
        Err(QuickLendXError::InvalidStatus)
    );
    assert_eq!(funded.status, InvoiceStatus::Funded);
}

#[test]
fn paid_defaulted_cancelled_and_refunded_are_terminal() {
    for status in [
        InvoiceStatus::Paid,
        InvoiceStatus::Defaulted,
        InvoiceStatus::Cancelled,
        InvoiceStatus::Refunded,
    ] {
        assert!(status.is_terminal(), "{status:?} must be terminal");
    }

    for status in [InvoiceStatus::Pending, InvoiceStatus::Verified, InvoiceStatus::Funded] {
        assert!(!status.is_terminal(), "{status:?} must remain active");
    }
}

#[test]
fn settlement_and_refund_keep_model_fields_consistent() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    let business = Address::generate(&env);
    let mut invoice = make_invoice(&env, &contract_id, &business);
    let investor = Address::generate(&env);

    invoice.mark_as_funded(&env, investor.clone(), 1_000, 5);
    invoice.mark_as_paid(&env, business.clone(), 10);
    assert_eq!(invoice.status, InvoiceStatus::Paid);
    assert_eq!(invoice.total_paid, 1_000);
    assert_eq!(invoice.settled_at, Some(10));
    assert_eq!(invoice.investor, Some(investor));

    invoice.mark_as_refunded(&env, business);
    assert_eq!(invoice.status, InvoiceStatus::Refunded);
    assert_eq!(invoice.funded_amount, 0);
    assert!(invoice.investor.is_none());
    assert_eq!(invoice.total_paid, 0);
}
