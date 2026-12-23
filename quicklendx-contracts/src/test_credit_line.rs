//! Tests for investor-provided revolving credit lines.

use super::*;
use crate::credit_line::CreditLineStatus;
use crate::invoice::InvoiceCategory;
use crate::types::{InvestmentStatus, InvoiceStatus};
use crate::{QuickLendXContract, QuickLendXContractClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env, String, Vec,
};

fn setup() -> (Env, QuickLendXContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let _ = client.try_initialize_admin(&admin);
    (env, client, admin)
}

fn setup_verified_business(
    env: &Env,
    client: &QuickLendXContractClient,
    admin: &Address,
) -> Address {
    let business = Address::generate(env);
    client.submit_kyc_application(&business, &String::from_str(env, "Business KYC"));
    client.verify_business(admin, &business);
    business
}

fn setup_verified_investor(env: &Env, client: &QuickLendXContractClient, limit: i128) -> Address {
    let investor = Address::generate(env);
    client.submit_investor_kyc(&investor, &String::from_str(env, "Investor KYC"));
    client.verify_investor(&investor, &limit);
    investor
}

fn setup_token(
    env: &Env,
    business: &Address,
    investor: &Address,
    contract_id: &Address,
) -> Address {
    let token_admin = Address::generate(env);
    let currency = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let token_client = token::Client::new(env, &currency);
    let sac_client = token::StellarAssetClient::new(env, &currency);
    let initial_balance = 1_000_000i128;
    sac_client.mint(business, &initial_balance);
    sac_client.mint(investor, &initial_balance);
    let expiration = env.ledger().sequence() + 10_000;
    token_client.approve(business, contract_id, &initial_balance, &expiration);
    token_client.approve(investor, contract_id, &initial_balance, &expiration);
    currency
}

fn store_verified_invoice(
    env: &Env,
    client: &QuickLendXContractClient,
    business: &Address,
    amount: i128,
    currency: &Address,
    due_date: u64,
) -> BytesN<32> {
    let invoice_id = client.store_invoice(
        business,
        &amount,
        currency,
        &due_date,
        &String::from_str(env, "Credit line invoice"),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    );
    client.verify_invoice(&invoice_id);
    invoice_id
}

fn open_line(
    env: &Env,
    client: &QuickLendXContractClient,
    investor: &Address,
    business: &Address,
    currency: &Address,
    limit: i128,
    max_tenor_secs: u64,
    expires_at: u64,
) -> BytesN<32> {
    client.open_credit_line(
        investor,
        business,
        currency,
        &limit,
        &500, // 5% facility rate
        &max_tenor_secs,
        &expires_at,
    )
}

#[test]
fn test_draw_credit_line_funds_verified_invoice_without_bid() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);
    client.add_currency(&admin, &currency);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 200_000,
    );
    let invoice_id =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);

    assert!(client.get_bids_for_invoice(&invoice_id).is_empty());

    let escrow_id = client.draw_credit_line(&line_id, &invoice_id);
    assert_ne!(escrow_id, BytesN::from_array(&env, &[0u8; 32]));

    let escrow = client.get_escrow_details(&invoice_id);
    assert_eq!(escrow.currency, currency);
    assert_eq!(escrow.amount, amount);
    assert_eq!(escrow.business, business);
    assert_eq!(escrow.status, payments::EscrowStatus::Held);

    let investment = client.get_investment(&invoice_id).unwrap();
    assert_eq!(investment.invoice_id, invoice_id);
    assert_eq!(investment.investor, investor);
    assert_eq!(investment.amount, amount);
    assert_eq!(investment.status, InvestmentStatus::Active);

    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.status, InvoiceStatus::Funded);
    assert_eq!(invoice.investor, Some(investor.clone()));
    assert_eq!(invoice.funded_amount, amount);

    let line = client.get_credit_line(&line_id);
    assert_eq!(line.status, CreditLineStatus::Open);
    assert_eq!(line.outstanding, amount);
    assert_eq!(line.available_limit(), 0);
    assert_eq!(line.rate_bps, 500);
}

#[test]
fn test_draw_rejected_beyond_facility_limit() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 200_000,
    );
    let first_invoice =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);
    client.draw_credit_line(&line_id, &first_invoice);

    let second_invoice =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);
    let result = client.try_draw_credit_line(&line_id, &second_invoice);
    assert!(result.is_err(), "draw beyond remaining limit must fail");
}

#[test]
fn test_draw_rejected_after_expiry() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 100,
    );
    let invoice_id =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);

    env.ledger().set_timestamp(now + 101);
    let result = client.try_draw_credit_line(&line_id, &invoice_id);
    assert!(result.is_err(), "draw after facility expiry must fail");
}

#[test]
fn test_draw_rejected_when_frozen_or_closed() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 200_000,
    );
    let invoice_id =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);

    client.freeze_credit_line(&line_id);
    assert!(client.try_draw_credit_line(&line_id, &invoice_id).is_err());

    client.close_credit_line(&line_id);
    let line = client.get_credit_line(&line_id);
    assert_eq!(line.status, CreditLineStatus::Closed);
    assert!(client.try_draw_credit_line(&line_id, &invoice_id).is_err());
}

#[test]
fn test_draw_rejected_for_wrong_currency_and_excess_tenor() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);
    let other_currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        100,
        now + 200_000,
    );

    let wrong_currency_invoice =
        store_verified_invoice(&env, &client, &business, amount, &other_currency, now + 50);
    assert!(client
        .try_draw_credit_line(&line_id, &wrong_currency_invoice)
        .is_err());

    let long_tenor_invoice =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);
    assert!(client
        .try_draw_credit_line(&line_id, &long_tenor_invoice)
        .is_err());
}

#[test]
fn test_settlement_restores_credit_line_limit() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 200_000,
    );
    let invoice_id =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);
    client.draw_credit_line(&line_id, &invoice_id);

    let investment = client.get_investment(&invoice_id).unwrap();
    client.settle_invoice(&invoice_id, &amount, &investment);

    let line = client.get_credit_line(&line_id);
    assert_eq!(line.outstanding, 0);
    assert_eq!(line.available_limit(), amount);

    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.status, InvoiceStatus::Paid);
    let settled_investment = client.get_investment(&invoice_id).unwrap();
    assert_eq!(settled_investment.status, InvestmentStatus::Completed);
}

#[test]
fn test_default_keeps_drawn_amount_locked() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);

    let now = env.ledger().timestamp();
    let amount = 5_000i128;
    let line_id = open_line(
        &env,
        &client,
        &investor,
        &business,
        &currency,
        amount,
        86_400,
        now + 200_000,
    );
    let invoice_id =
        store_verified_invoice(&env, &client, &business, amount, &currency, now + 86_400);
    client.draw_credit_line(&line_id, &invoice_id);

    let due_date = client.get_invoice(&invoice_id).due_date;
    env.ledger()
        .set_timestamp(due_date + crate::defaults::DEFAULT_GRACE_PERIOD + 1);
    env.as_contract(&contract_id, || {
        crate::defaults::mark_invoice_defaulted(&env, &invoice_id, None)
            .expect("invoice should default after grace period");
    });

    let line = client.get_credit_line(&line_id);
    assert_eq!(
        line.outstanding, amount,
        "defaulted draw must remain locked against the facility"
    );
    assert_eq!(line.available_limit(), 0);
}

#[test]
fn test_credit_line_paged_getters() {
    let (env, client, admin) = setup();
    let contract_id = client.address.clone();
    let business = setup_verified_business(&env, &client, &admin);
    let investor = setup_verified_investor(&env, &client, 100_000);
    let currency = setup_token(&env, &business, &investor, &contract_id);
    let now = env.ledger().timestamp();

    for _ in 0..3 {
        open_line(
            &env,
            &client,
            &investor,
            &business,
            &currency,
            5_000,
            86_400,
            now + 200_000,
        );
    }

    let first = client.get_credit_lines_for_business(&business, &None, &2);
    assert_eq!(first.total_count, 3);
    assert_eq!(first.items.len(), 2);
    assert!(first.has_more);
    assert!(first.next_cursor.is_some());

    let second = client.get_credit_lines_for_business(&business, &first.next_cursor, &2);
    assert_eq!(second.items.len(), 1);
    assert!(!second.has_more);
    assert!(second.next_cursor.is_none());

    let investor_page = client.get_credit_lines_for_investor(&investor, &None, &10);
    assert_eq!(investor_page.total_count, 3);
    assert_eq!(investor_page.items.len(), 3);
}
