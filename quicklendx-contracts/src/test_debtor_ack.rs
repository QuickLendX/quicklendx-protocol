#![cfg(test)]

use crate::errors::QuickLendXError;
use crate::invoice::{InvoiceCategory, InvoiceStatus};
use crate::QuickLendXContract;
use crate::QuickLendXContractClient;
use soroban_sdk::{
    testutils::Address as _,
    token, Address, BytesN, Env, String, Vec,
};

fn nonce(env: &Env, last: u8) -> String {
    let mut bytes = [b'0'; 64];
    bytes[63] = last;
    String::from_str(env, core::str::from_utf8(&bytes).unwrap())
}

fn create_pending_invoice(
    env: &Env,
    client: &QuickLendXContractClient,
    business: &Address,
    currency: &Address,
    amount: i128,
    due_date: u64,
    description: &str,
) -> BytesN<32> {
    client.store_invoice(
        business,
        &amount,
        currency,
        &due_date,
        &String::from_str(env, description),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    )
}

fn setup_funded_invoice(
    env: &Env,
    client: &QuickLendXContractClient,
    contract_id: &Address,
    amount: i128,
) -> (BytesN<32>, Address, Address, Address) {
    let admin = Address::generate(env);
    let business = Address::generate(env);
    let investor = Address::generate(env);
    let debtor = Address::generate(env);
    let token_admin = Address::generate(env);
    let currency = env
        .register_stellar_asset_contract_v2(token_admin.clone())
        .address();
    let token_client = token::Client::new(env, &currency);
    let sac_client = token::StellarAssetClient::new(env, &currency);
    let initial_balance = 50_000i128;
    for holder in [&business, &investor, &debtor] {
        sac_client.mint(holder, &initial_balance);
        let expiration = env.ledger().sequence() + 10_000;
        token_client.approve(holder, contract_id, &initial_balance, &expiration);
    }

    client.set_admin(&admin);
    client.submit_kyc_application(&business, &String::from_str(env, "business-kyc"));
    client.verify_business(&admin, &business);

    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = create_pending_invoice(
        env,
        client,
        &business,
        &currency,
        amount,
        due_date,
        "debtor acknowledgement invoice",
    );
    client.nominate_debtor(&invoice_id, &debtor);
    client.acknowledge_invoice(&invoice_id, &amount, &due_date);

    client.verify_invoice(&invoice_id);
    client.submit_investor_kyc(&investor, &String::from_str(env, "investor-kyc"));
    client.verify_investor(&investor, &initial_balance);
    let bid_id = client.place_bid(
        &investor,
        &invoice_id,
        &amount,
        &(amount + 100),
        &BytesN::from_array(env, &[0u8; 32]),
    );
    client.accept_bid(&invoice_id, &bid_id);

    (invoice_id, business, investor, debtor)
}

#[test]
fn test_nominate_acknowledge_and_filter() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let business = Address::generate(&env);
    client.submit_kyc_application(&business, &String::from_str(&env, "business-kyc"));
    client.verify_business(&admin, &business);

    let currency = Address::generate(&env);
    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = create_pending_invoice(
        &env,
        &client,
        &business,
        &currency,
        1_000,
        due_date,
        "ack invoice",
    );

    let debtor = Address::generate(&env);
    client.nominate_debtor(&invoice_id, &debtor);
    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.debtor, Some(debtor.clone()));
    assert!(!invoice.is_debtor_acknowledged());
    assert!(!client.is_debtor_acknowledged(&invoice_id));

    client.acknowledge_invoice(&invoice_id, &1_000, &due_date);
    let invoice = client.get_invoice(&invoice_id);
    assert!(invoice.is_debtor_acknowledged());
    assert!(invoice.debtor_acknowledged_at.is_some());
    assert!(invoice.debtor_ack_hash.is_some());
    assert!(client.is_debtor_acknowledged(&invoice_id));

    let acknowledged = client.get_invoices_by_acknowledgement(&true);
    let others = client.get_invoices_by_acknowledgement(&false);
    assert!(acknowledged.contains(&invoice_id));
    assert!(!others.contains(&invoice_id));

    let results = client.search_invoices(&String::from_str(&env, "ack"), &true);
    assert_eq!(results.len(), 1);
}

#[test]
fn test_mismatched_terms_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let business = Address::generate(&env);
    client.submit_kyc_application(&business, &String::from_str(&env, "business-kyc"));
    client.verify_business(&admin, &business);

    let currency = Address::generate(&env);
    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = create_pending_invoice(
        &env,
        &client,
        &business,
        &currency,
        1_000,
        due_date,
        "mismatch invoice",
    );

    let debtor = Address::generate(&env);
    client.nominate_debtor(&invoice_id, &debtor);

    let wrong_amount = client.try_acknowledge_invoice(&invoice_id, &999, &due_date);
    assert!(wrong_amount.is_err());
    assert_eq!(
        wrong_amount.unwrap_err().unwrap(),
        QuickLendXError::InvalidAmount
    );

    let wrong_due_date = client.try_acknowledge_invoice(&invoice_id, &1_000, &(due_date + 1));
    assert!(wrong_due_date.is_err());
    assert_eq!(
        wrong_due_date.unwrap_err().unwrap(),
        QuickLendXError::InvoiceDueDateInvalid
    );

    assert!(!client.get_invoice(&invoice_id).is_debtor_acknowledged());
}

#[test]
fn test_debtor_pays_in_full() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let (invoice_id, _business, _investor, debtor) =
        setup_funded_invoice(&env, &client, &contract_id, 1_000);

    client.process_partial_payment(&invoice_id, &debtor, &1_000, &nonce(&env, b'1'));

    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.status, InvoiceStatus::Paid);
    assert_eq!(invoice.total_paid, 1_000);
    let last = invoice.payment_history.get(0).unwrap();
    assert_eq!(last.payer, debtor);
}

#[test]
fn test_mixed_business_and_debtor_partial_payments() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let (invoice_id, business, _investor, debtor) =
        setup_funded_invoice(&env, &client, &contract_id, 1_000);

    client.process_partial_payment(&invoice_id, &debtor, &400, &nonce(&env, b'2'));
    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.total_paid, 400);
    assert_eq!(invoice.status, InvoiceStatus::Funded);

    client.process_partial_payment(&invoice_id, &business, &600, &nonce(&env, b'3'));
    let invoice = client.get_invoice(&invoice_id);
    assert_eq!(invoice.total_paid, 1_000);
    assert_eq!(invoice.status, InvoiceStatus::Paid);
}

#[test]
fn test_stranger_payer_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let (invoice_id, _business, _investor, _debtor) =
        setup_funded_invoice(&env, &client, &contract_id, 1_000);

    let stranger = Address::generate(&env);
    let result = client.try_process_partial_payment(
        &invoice_id,
        &stranger,
        &100,
        &nonce(&env, b'4'),
    );
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        QuickLendXError::NotBusinessOwner
    );
    assert_eq!(client.get_invoice(&invoice_id).total_paid, 0);
}

#[test]
fn test_amount_change_clears_acknowledgement() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let business = Address::generate(&env);
    client.submit_kyc_application(&business, &String::from_str(&env, "business-kyc"));
    client.verify_business(&admin, &business);

    let currency = Address::generate(&env);
    let due_date = env.ledger().timestamp() + 86_400;
    let invoice_id = create_pending_invoice(
        &env,
        &client,
        &business,
        &currency,
        1_000,
        due_date,
        "terms change invoice",
    );
    let debtor = Address::generate(&env);
    client.nominate_debtor(&invoice_id, &debtor);
    client.acknowledge_invoice(&invoice_id, &1_000, &due_date);
    assert!(client.is_debtor_acknowledged(&invoice_id));

    env.as_contract(&contract_id, || {
        let mut invoice = crate::storage::InvoiceStorage::get_invoice(&env, &invoice_id).unwrap();
        invoice.amount = 2_000;
        crate::storage::InvoiceStorage::update_invoice(&env, &invoice);
    });

    let invoice = client.get_invoice(&invoice_id);
    assert!(!invoice.is_debtor_acknowledged());
    assert!(!client.is_debtor_acknowledged(&invoice_id));
}
