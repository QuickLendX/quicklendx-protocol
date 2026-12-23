#![allow(deprecated)]

use super::topics::{
    TOPIC_POSITION_OFFERED, TOPIC_POSITION_OFFER_CANCELLED, TOPIC_POSITION_TRANSFERRED,
};
use soroban_sdk::{Address, BytesN, Env, Symbol};

pub fn emit_position_offered(env: &Env, offer: &crate::investment_transfer::PositionOffer) {
    env.events().publish(
        (Symbol::new(env, TOPIC_POSITION_OFFERED),),
        (offer.investment_id.clone(), offer.seller.clone(), offer.buyer.clone(), offer.price, offer.expires_at),
    );
}

pub fn emit_position_transferred(env: &Env, offer: &crate::investment_transfer::PositionOffer) {
    env.events().publish(
        (Symbol::new(env, TOPIC_POSITION_TRANSFERRED),),
        (offer.investment_id.clone(), offer.seller.clone(), offer.buyer.clone(), offer.price, env.ledger().timestamp()),
    );
}

pub fn emit_position_offer_cancelled(env: &Env, investment_id: &BytesN<32>, seller: &Address, buyer: &Address) {
    env.events().publish(
        (Symbol::new(env, TOPIC_POSITION_OFFER_CANCELLED),),
        (investment_id.clone(), seller.clone(), buyer.clone(), env.ledger().timestamp()),
    );
}
