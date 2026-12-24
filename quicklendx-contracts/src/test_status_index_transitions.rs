/// Tests that default and settlement transitions leave the status indexes with
/// each invoice listed exactly once under its new status and absent from its old
/// status, relying on `InvoiceStorage::update_invoice` to maintain the index.
use super::*;
use crate::invoice::{InvoiceCategory, InvoiceStatus};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env, String, Vec,
};

const GRACE: u64 = 7 * 24 * 60 * 60;

fn setup() -> (Env, QuickLendXContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    client.initialize_fee_system(&admin);
    (env, client, admin)
}

fn fund_invoice(
    env: &Env,
    client: &QuickLendXContractClient,
    admin: &Address,
    business: &Address,
    investor: &Address,
    amount: i128,
) -> BytesN<32> {
    let token_admin = Address::generate(env);
    let currency = env
        .register_stellar_asset_contract_v2(token_admin.clone())
        .address();
    let sac = token::StellarAssetClient::new(env, &currency);
    let tok = token::Client::new(env, &currency);

    client.add_currency(admin, &currency);
    sac.mint(business, &amount);
    sac.mint(investor, &amount);
    let expiry = env.ledger().sequence() + 10_000;
    tok.approve(business, &client.address, &amount, &expiry);
    tok.approve(investor, &client.address, &amount, &expiry);

    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = client.store_invoice(
        business,
        &amount,
        &currency,
        &due_date,
        &String::from_str(env, "status index transition"),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    );
    client.verify_invoice(&invoice_id);

    let bid_id = client.place_bid(
        investor,
        &invoice_id,
        &amount,
        &(amount + 100),
        &BytesN::from_array(env, &[0u8; 32]),
    );
    client.accept_bid(&invoice_id, &bid_id);

    invoice_id
}

fn create_business_and_investor(
    env: &Env,
    client: &QuickLendXContractClient,
    admin: &Address,
) -> (Address, Address) {
    let business = Address::generate(env);
    client.submit_kyc_application(&business, &String::from_str(env, "kyc"));
    client.verify_business(admin, &business);

    let investor = Address::generate(env);
    client.submit_investor_kyc(&investor, &String::from_str(env, "kyc"));
    client.verify_investor(&investor, &10_000);

    (business, investor)
}

fn count_in_status(
    client: &QuickLendXContractClient,
    status: InvoiceStatus,
    invoice_id: &BytesN<32>,
) -> u32 {
    client
        .get_invoices_by_status(&status)
        .iter()
        .filter(|id| id == invoice_id)
        .count() as u32
}

#[test]
fn default_lists_invoice_once_under_defaulted_and_removes_from_funded() {
    let (env, client, admin) = setup();
    let (business, investor) = create_business_and_investor(&env, &client, &admin);
    let invoice_id = fund_invoice(&env, &client, &admin, &business, &investor, 1_000);

    let due = client.get_invoice(&invoice_id).due_date;
    env.ledger().set_timestamp(due + GRACE + 1);

    client.mark_invoice_defaulted(&invoice_id, &Some(GRACE));

    assert_eq!(client.get_invoice(&invoice_id).status, InvoiceStatus::Defaulted);
    assert_eq!(
        count_in_status(&client, InvoiceStatus::Defaulted, &invoice_id),
        1,
        "invoice must be listed exactly once under Defaulted"
    );
    assert_eq!(
        count_in_status(&client, InvoiceStatus::Funded, &invoice_id),
        0,
        "invoice must be absent from Funded"
    );
}

#[test]
fn settlement_lists_invoice_once_under_paid_and_removes_from_funded() {
    let (env, client, admin) = setup();
    let (business, investor) = create_business_and_investor(&env, &client, &admin);
    let amount = 1_000i128;
    let invoice_id = fund_invoice(&env, &client, &admin, &business, &investor, amount);

    client.settle_invoice(
        &invoice_id,
        &amount,
        &client.get_investment(&invoice_id).unwrap(),
    );

    assert_eq!(client.get_invoice(&invoice_id).status, InvoiceStatus::Paid);
    assert_eq!(
        count_in_status(&client, InvoiceStatus::Paid, &invoice_id),
        1,
        "invoice must be listed exactly once under Paid"
    );
    assert_eq!(
        count_in_status(&client, InvoiceStatus::Funded, &invoice_id),
        0,
        "invoice must be absent from Funded"
    );
}
