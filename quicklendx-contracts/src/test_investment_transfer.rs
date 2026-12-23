#![cfg(test)]

use crate::investment::InvestmentStorage;
use crate::investment_transfer::{
    accept_position_offer, cancel_position_offer, offer_position,
};
use crate::types::{Investment, InvestmentStatus};
use crate::errors::QuickLendXError;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, BytesN, Env,
};

fn investment(env: &Env, seller: &Address) -> Investment {
    Investment {
        investment_id: BytesN::from_array(env, &[7; 32]),
        invoice_id: BytesN::from_array(env, &[8; 32]),
        investor: seller.clone(),
        amount: 100,
        funded_at: 1,
        status: InvestmentStatus::Active,
        insurance: soroban_sdk::Vec::new(env),
    }
}

#[test]
fn self_transfer_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let seller = Address::generate(&env);
    let id = BytesN::from_array(&env, &[7; 32]);
    InvestmentStorage::store_investment(&env, &investment(&env, &seller));

    let result = offer_position(&env, &id, &seller, 100, env.ledger().timestamp() + 100);
    assert_eq!(result, Err(QuickLendXError::PositionOfferSelfTransfer));
}

#[test]
fn cancel_prevents_accept() {
    let env = Env::default();
    env.mock_all_auths();
    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    let id = BytesN::from_array(&env, &[7; 32]);
    InvestmentStorage::store_investment(&env, &investment(&env, &seller));

    offer_position(&env, &id, &buyer, 100, env.ledger().timestamp() + 100).unwrap();
    cancel_position_offer(&env, &id).unwrap();
    assert_eq!(
        accept_position_offer(&env, &id),
        Err(QuickLendXError::PositionOfferNotFound)
    );
}

#[test]
fn double_accept_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    let id = BytesN::from_array(&env, &[7; 32]);
    InvestmentStorage::store_investment(&env, &investment(&env, &seller));

    offer_position(&env, &id, &buyer, 100, env.ledger().timestamp() + 100).unwrap();
    assert_eq!(
        accept_position_offer(&env, &id),
        Err(QuickLendXError::StorageKeyNotFound)
    );
    assert_eq!(
        accept_position_offer(&env, &id),
        Err(QuickLendXError::StorageKeyNotFound)
    );
}
