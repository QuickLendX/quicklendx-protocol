//! Exercise the canonical regulatory gate and both public call sites.
use crate::errors::QuickLendXError;
use crate::regulatory::{block_actor_for_test, require_regulatory_ok};
use crate::types::InvoiceCategory;
use crate::{QuickLendXContract, QuickLendXContractClient};
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, String, Vec};

fn setup(env: &Env) -> (Address, Address) {
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.initialize_admin(&admin);
    client.initialize_protocol_limits(&admin);
    (contract_id, admin)
}

fn verified_business(env: &Env, client: &QuickLendXContractClient<'_>, admin: &Address) -> Address {
    let business = Address::generate(env);
    client.submit_kyc_application(&business, &String::from_str(env, "Business KYC data"));
    client.verify_business(admin, &business);
    business
}

fn store_invoice(
    env: &Env,
    client: &QuickLendXContractClient<'_>,
    business: &Address,
) -> BytesN<32> {
    client.store_invoice(
        business,
        &100_000i128,
        &Address::generate(env),
        &(env.ledger().timestamp() + 86_400),
        &String::from_str(env, "Test invoice"),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    )
}

#[test]
fn blocked_business_cannot_store_invoice_but_other_business_can() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let blocked = verified_business(&env, &client, &admin);
    let allowed = verified_business(&env, &client, &admin);
    env.as_contract(&contract_id, || block_actor_for_test(&env, &blocked));

    assert_eq!(
        client.try_store_invoice(
            &blocked,
            &100_000i128,
            &Address::generate(&env),
            &(env.ledger().timestamp() + 86_400),
            &String::from_str(&env, "Blocked invoice"),
            &InvoiceCategory::Services,
            &Vec::new(&env),
            &None,
        ),
        Err(Ok(QuickLendXError::Unauthorized)),
    );
    let invoice_id = store_invoice(&env, &client, &allowed);
    assert_eq!(client.get_invoice(&invoice_id).business, allowed);
}

#[test]
fn blocked_investor_cannot_place_bid_but_other_investor_can() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let business = verified_business(&env, &client, &admin);
    let invoice_id = store_invoice(&env, &client, &business);
    client.verify_invoice(&invoice_id);
    let blocked = Address::generate(&env);
    let allowed = Address::generate(&env);
    for investor in [&blocked, &allowed] {
        client.submit_investor_kyc(investor, &String::from_str(&env, "Investor KYC data"));
        client.verify_investor(investor, &1_000_000i128);
    }
    env.as_contract(&contract_id, || block_actor_for_test(&env, &blocked));
    let salt = BytesN::from_array(&env, &[0; 32]);
    assert_eq!(
        client.try_place_bid(&blocked, &invoice_id, &1_000i128, &1_100i128, &salt),
        Err(Ok(QuickLendXError::Unauthorized)),
    );
    client.place_bid(&allowed, &invoice_id, &1_000i128, &1_100i128, &salt);
}

#[test]
fn returns_ok_for_pending_rejected_and_verified_businesses() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let pending = Address::generate(&env);
    client.submit_kyc_application(&pending, &String::from_str(&env, "Pending KYC"));
    let rejected = Address::generate(&env);
    client.submit_kyc_application(&rejected, &String::from_str(&env, "Rejected KYC"));
    client.reject_business(&admin, &rejected, &String::from_str(&env, "Not eligible"));
    let verified = verified_business(&env, &client, &admin);
    env.as_contract(&contract_id, || {
        for actor in [&pending, &rejected, &verified] {
            assert!(require_regulatory_ok(&env, actor).is_ok());
        }
    });
}
