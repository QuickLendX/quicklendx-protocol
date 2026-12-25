//! Regression tests for `accept_bid_and_fund` currency matching and whitelist enforcement.
//!
//! These tests verify that the funded escrow always uses the invoice currency
//! and that currency whitelist enforcement happens before funding.

use super::*;
use crate::invoice::InvoiceCategory;
use soroban_sdk::{testutils::Address as _, token, Address, BytesN, Env, String, Vec};

fn setup() -> (Env, QuickLendXContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    (env, client, admin)
}

fn kyc_data(env: &Env) -> String {
    String::from_str(
        env,
        "{\"business_name\":\"TestBiz\",\"tax_id\":\"123456789\",\
         \"registration_number\":\"REG123\",\"address\":\"123 Business St\",\
         \"phone\":\"+1234567890\",\"email\":\"testbiz@example.com\"}",
    )
}

fn setup_verified_business(
    env: &Env,
    client: &QuickLendXContractClient,
    admin: &Address,
) -> Address {
    let business = Address::generate(env);
    client.submit_kyc_application(&business, &kyc_data(env));
    client.verify_business(admin, &business);
    business
}

fn setup_verified_investor(
    env: &Env,
    client: &QuickLendXContractClient,
    limit: i128,
) -> Address {
    let investor = Address::generate(env);
    client.submit_investor_kyc(&investor, &String::from_str(env, "KYC"));
    client.verify_investor(&investor, &limit);
    investor
}

/// Create a Stellar Asset Contract token, fund the investor and approve the
/// QuickLendX contract to pull the escrow amount.
fn setup_token(
    env: &Env,
    contract_id: &Address,
    investor: &Address,
    amount: i128,
) -> Address {
    let token_admin = Address::generate(env);
    let currency = env.register_stellar_asset_contract_v2(token_admin).address();
    let sac_client = token::StellarAssetClient::new(env, &currency);
    sac_client.mint(investor, &amount);
    let expiration = env.ledger().sequence() + 10_000;
    token::Client::new(env, &currency).approve(investor, contract_id, &amount, &expiration);
    currency
}

#[test]
fn test_accept_bid_and_fund_uses_invoice_currency_for_escrow_and_release() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();

    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 50_000);

    let currency = setup_token(&env, &contract_id, &investor, 50_000);
    client.add_currency(&admin, &currency);

    let amount = 5_000i128;
    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = client.store_invoice(
        &business,
        &amount,
        &currency,
        &due_date,
        &String::from_str(&env, "Invoice currency match test"),
        &InvoiceCategory::Services,
        &Vec::new(&env),
        &None,
    );
    client.verify_invoice(&invoice_id);

    let bid_id = client.place_bid(
        &investor,
        &invoice_id,
        &amount,
        &(amount + 500),
        &BytesN::from_array(&env, &[0u8; 32]),
    );

    let investor_balance_before = token::Client::new(&env, &currency).balance(&investor);
    let contract_balance_before = token::Client::new(&env, &currency).balance(&contract_id);

    client.accept_bid_and_fund(&invoice_id, &bid_id);

    let escrow = client.get_escrow_details(&invoice_id);
    assert_eq!(
        escrow.currency, currency,
        "Escrow currency must match invoice currency"
    );
    assert_eq!(
        escrow.amount, amount,
        "Escrow amount should equal accepted bid amount"
    );
    assert_eq!(
        escrow.business, business,
        "Escrow business should match invoice business"
    );
    assert_eq!(escrow.status, payments::EscrowStatus::Held);

    assert_eq!(
        token::Client::new(&env, &currency).balance(&investor),
        investor_balance_before - amount,
        "Investor balance should decrease by funded amount"
    );
    assert_eq!(
        token::Client::new(&env, &currency).balance(&contract_id),
        contract_balance_before + amount,
        "Contract balance should increase by funded amount"
    );

    client.approve_early_escrow_release(&invoice_id, &business);
    client.approve_early_escrow_release(&invoice_id, &investor);
    client.release_escrow_funds(&invoice_id);

    assert_eq!(
        client.get_escrow_status(&invoice_id),
        payments::EscrowStatus::Released,
        "Released escrow should reflect final release state"
    );
    assert_eq!(
        token::Client::new(&env, &currency).balance(&business),
        amount,
        "Business should receive the released funds in the same invoice currency"
    );
}

#[test]
fn test_place_bid_rejected_when_invoice_currency_removed_from_whitelist() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();

    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 50_000);

    let currency = setup_token(&env, &contract_id, &investor, 50_000);
    let other_currency = Address::generate(&env);

    // Keep a second currency whitelisted so removing `currency` leaves a
    // non-empty whitelist. An empty whitelist allows every currency by design.
    client.add_currency(&admin, &currency);
    client.add_currency(&admin, &other_currency);

    let amount = 5_000i128;
    let invoice_id = client.store_invoice(
        &business,
        &amount,
        &currency,
        &(env.ledger().timestamp() + 86_400),
        &String::from_str(&env, "Whitelist removal regression test"),
        &InvoiceCategory::Services,
        &Vec::new(&env),
        &None,
    );
    client.verify_invoice(&invoice_id);

    client.remove_currency(&admin, &currency);

    let result = client.try_place_bid(
        &investor,
        &invoice_id,
        &amount,
        &(amount + 500),
        &BytesN::from_array(&env, &[0u8; 32]),
    );
    assert!(
        result.is_err(),
        "Bid placement must be rejected when invoice currency is no longer whitelisted"
    );
    assert!(
        client.try_get_escrow_details(&invoice_id).is_err(),
        "No escrow should exist after a rejected bid placement"
    );
}
