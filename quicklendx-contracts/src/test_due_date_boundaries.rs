#![cfg(test)]

use crate::errors::QuickLendXError;
use crate::invoice::{Invoice, InvoiceCategory};
use crate::protocol_limits::ProtocolLimitsContract;
use crate::{QuickLendXContract, QuickLendXContractClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env, String, Vec,
};

fn setup() -> (Env, QuickLendXContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.initialize_admin(&admin);
    (env, client, admin)
}

fn verified_business(
    env: &Env,
    client: &QuickLendXContractClient,
    admin: &Address,
) -> Address {
    let business = Address::generate(env);
    client.submit_kyc_application(&business, &String::from_str(env, "KYC"));
    client.verify_business(admin, &business);
    business
}

fn store_invoice(
    env: &Env,
    client: &QuickLendXContractClient,
    business: &Address,
    due_date: u64,
) -> Result<soroban_sdk::BytesN<32>, QuickLendXError> {
    match client.try_store_invoice(
        business,
        &1_000,
        &Address::generate(env),
        &due_date,
        &String::from_str(env, "Due-date boundary"),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    ) {
        Ok(Ok(id)) => Ok(id),
        Err(Ok(error)) => Err(error),
        other => panic!("unexpected invocation result: {:?}", other),
    }
}

#[test]
fn due_date_equal_to_current_timestamp_is_rejected() {
    let (env, client, admin) = setup();
    let business = verified_business(&env, &client, &admin);
    let now = 1_000_000;
    env.ledger().set_timestamp(now);

    assert_eq!(
        store_invoice(&env, &client, &business, now),
        Err(QuickLendXError::InvoiceDueDateInvalid)
    );
}

#[test]
fn due_date_one_second_after_now_is_accepted() {
    let (env, client, admin) = setup();
    let business = verified_business(&env, &client, &admin);
    let now = 1_000_000;
    env.ledger().set_timestamp(now);

    assert!(store_invoice(&env, &client, &business, now + 1).is_ok());
}

#[test]
fn past_and_zero_due_dates_are_rejected() {
    let (env, client, admin) = setup();
    let business = verified_business(&env, &client, &admin);
    let now = 1_000;
    env.ledger().set_timestamp(now);

    assert_eq!(
        store_invoice(&env, &client, &business, now - 1),
        Err(QuickLendXError::InvoiceDueDateInvalid)
    );
    assert_eq!(
        store_invoice(&env, &client, &business, 0),
        Err(QuickLendXError::InvoiceDueDateInvalid)
    );
}

#[test]
fn due_date_at_configured_horizon_is_accepted() {
    let (env, client, admin) = setup();
    let business = verified_business(&env, &client, &admin);
    let now = env.ledger().timestamp();
    let due_date = now + 365 * 86_400;

    assert!(store_invoice(&env, &client, &business, due_date).is_ok());
}

#[test]
fn invoice_is_not_overdue_at_due_date_but_is_overdue_afterward() {
    let (env, client, _) = setup();
    let contract_id = client.address.clone();
    let due_date = env.ledger().timestamp() + 86_400;
    let invoice = env.as_contract(&contract_id, || {
        Invoice::new(
            &env,
            Address::generate(&env),
            1_000,
            Address::generate(&env),
            due_date,
            String::from_str(&env, "Overdue boundary"),
            InvoiceCategory::Services,
            Vec::new(&env),
        )
        .unwrap()
    });

    assert!(!invoice.is_overdue(due_date));
    assert!(invoice.is_overdue(due_date + 1));
}

#[test]
fn grace_deadline_saturates_for_legacy_callers() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    env.ledger().set_timestamp(1);
    let invoice = env.as_contract(&contract_id, || {
        Invoice::new(
            &env,
            Address::generate(&env),
            1_000,
            Address::generate(&env),
            u64::MAX,
            String::from_str(&env, "Grace overflow"),
            InvoiceCategory::Services,
            Vec::new(&env),
        )
        .unwrap()
    });

    assert_eq!(invoice.grace_deadline(1), u64::MAX);
    assert_eq!(
        invoice.checked_grace_deadline(1),
        Err(QuickLendXError::InvalidTimestamp)
    );
}

#[test]
fn protocol_limit_validation_rejects_due_date_outside_horizon() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    env.ledger().set_timestamp(1_000);

    let result = env.as_contract(&contract_id, || {
        ProtocolLimitsContract::validate_invoice(env.clone(), 1_000, 1_000 + 366 * 86_400)
    });

    assert_eq!(result, Err(QuickLendXError::InvoiceDueDateInvalid));
}
