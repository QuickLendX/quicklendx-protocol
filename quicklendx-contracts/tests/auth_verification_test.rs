#![cfg(test)]
#![allow(clippy::disallowed_methods)]

extern crate std;

use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction},
    Address, BytesN, Env, IntoVal, String, Symbol, Vec,
};

use quicklendx_contracts::{types::InvoiceCategory, QuickLendXContract, QuickLendXContractClient};

fn setup_verified_invoice(
    env: &Env,
    client: &QuickLendXContractClient<'_>,
    investor: &Address,
) -> BytesN<32> {
    env.mock_all_auths();
    let admin = Address::generate(env);
    client.initialize_admin(&admin);
    client.initialize_protocol_limits(&admin);

    let business = Address::generate(env);
    client.submit_kyc_application(&business, &String::from_str(env, "Business KYC data"));
    client.verify_business(&admin, &business);

    let invoice_id = client.store_invoice(
        &business,
        &100_000i128,
        &Address::generate(env),
        &(env.ledger().timestamp() + 86_400),
        &String::from_str(env, "Test Invoice"),
        &InvoiceCategory::Services,
        &Vec::new(env),
        &None,
    );
    client.verify_invoice(&invoice_id);

    client.submit_investor_kyc(investor, &String::from_str(env, "Investor KYC data"));
    // Even the lowest risk multiplier leaves capacity above the generated bids.
    client.verify_investor(investor, &1_000_000i128);
    invoice_id
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    #[test]
    fn asserts_single_auth_count_when_user_places_bid(
        bid_amount in 1_000..50_000i128,
        expected_return in 50_001..100_000i128
    ) {
        let env = Env::default();
        let contract_id = env.register(QuickLendXContract, ());
        let client = QuickLendXContractClient::new(&env, &contract_id);

        let investor = Address::generate(&env);
        let invoice_id = setup_verified_invoice(&env, &client, &investor);
        let salt = BytesN::from_array(&env, &[0u8; 32]);

        // Record only the bid's authorization, excluding all setup calls.
        env.mock_all_auths();
        client.place_bid(&investor, &invoice_id, &bid_amount, &expected_return, &salt);

        let auths = env.auths();

        assert_eq!(auths.len(), 1, "place_bid must require exactly one authorization");
        let (auth_address, invocation) = &auths[0];

        assert_eq!(auth_address, &investor, "The auth address must match the investor");

        assert_eq!(
            invocation.function,
            AuthorizedFunction::Contract((
                contract_id.clone(),
                Symbol::new(&env, "place_bid"),
                (&investor, invoice_id, bid_amount, expected_return, salt).into_val(&env),
            )),
            "Auth payload does not match expected place_bid function boundaries"
        );
    }
}

#[test]
fn fails_when_authorization_is_missing_for_protected_entrypoint() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let rogue_user = Address::generate(&env);

    let invoice_id = BytesN::from_array(&env, &[1u8; 32]);
    let salt = BytesN::from_array(&env, &[0u8; 32]);
    let bid_amount = 1000i128;
    let expected_return = 5000i128;

    let result = client.try_place_bid(
        &rogue_user,
        &invoice_id,
        &bid_amount,
        &expected_return,
        &salt,
    );

    assert!(
        result.is_err(),
        "Contract must trap/fail when an operation requiring auth() is invoked without proper authorization"
    );
}
