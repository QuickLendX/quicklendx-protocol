use crate::errors::QuickLendXError;
use crate::investment::{require_investment_active, InvestmentStorage};
use crate::payments::escrow::{get_investor_available_capacity, EscrowStorage};
use crate::payments::transfer::transfer_funds;
use crate::reentrancy::with_payment_guard;
use crate::storage::{extend_persistent_ttl, InvoiceStorage};
use crate::types::{DisputeStatus, InvestmentStatus};
use crate::verification::{
    require_investor_not_frozen, InvestorVerificationStorage,
};
use soroban_sdk::{contracttype, symbol_short, Address, BytesN, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PositionOffer {
    pub investment_id: BytesN<32>,
    pub seller: Address,
    pub buyer: Address,
    pub price: i128,
    pub expires_at: u64,
}

fn offer_key(investment_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("pos_off"), investment_id.clone())
}

pub fn offer_position(
    env: &Env,
    investment_id: &BytesN<32>,
    buyer: &Address,
    price: i128,
    expires_at: u64,
) -> Result<(), QuickLendXError> {
    let investment = InvestmentStorage::get_investment(env, investment_id)
        .ok_or(QuickLendXError::StorageKeyNotFound)?;
    require_investment_active(&investment)?;
    investment.investor.require_auth();
    if investment.investor == *buyer {
        return Err(QuickLendXError::PositionOfferSelfTransfer);
    }
    if price <= 0 {
        return Err(QuickLendXError::InvalidAmount);
    }
    if expires_at <= env.ledger().timestamp() {
        return Err(QuickLendXError::InvalidTimestamp);
    }

    let key = offer_key(investment_id);
    if env.storage().persistent().has(&key) {
        return Err(QuickLendXError::PositionAlreadyOffered);
    }

    let offer = PositionOffer {
        investment_id: investment_id.clone(),
        seller: investment.investor,
        buyer: buyer.clone(),
        price,
        expires_at,
    };
    env.storage().persistent().set(&key, &offer);
    extend_persistent_ttl(env, &key);
    crate::events::emit_position_offered(env, &offer);
    Ok(())
}

pub fn cancel_position_offer(
    env: &Env,
    investment_id: &BytesN<32>,
) -> Result<(), QuickLendXError> {
    let key = offer_key(investment_id);
    let offer: PositionOffer = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(QuickLendXError::PositionOfferNotFound)?;
    offer.seller.require_auth();
    env.storage().persistent().remove(&key);
    crate::events::emit_position_offer_cancelled(env, investment_id, &offer.seller, &offer.buyer);
    Ok(())
}

pub fn get_position_offer(env: &Env, investment_id: &BytesN<32>) -> Option<PositionOffer> {
    let key = offer_key(investment_id);
    let offer = env.storage().persistent().get(&key);
    if offer.is_some() {
        extend_persistent_ttl(env, &key);
    }
    offer
}

pub fn accept_position_offer(
    env: &Env,
    investment_id: &BytesN<32>,
) -> Result<(), QuickLendXError> {
    with_payment_guard(env, || {
        let key = offer_key(investment_id);
        let offer: PositionOffer = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(QuickLendXError::PositionOfferNotFound)?;
        offer.buyer.require_auth();
        if offer.expires_at <= env.ledger().timestamp() {
            env.storage().persistent().remove(&key);
            return Err(QuickLendXError::PositionOfferExpired);
        }
        if offer.buyer == offer.seller {
            return Err(QuickLendXError::PositionOfferSelfTransfer);
        }

        let mut investment = InvestmentStorage::get_investment(env, investment_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        require_investment_active(&investment)?;
        if investment.investor != offer.seller {
            return Err(QuickLendXError::InvalidStatus);
        }
        if investment.status != InvestmentStatus::Active {
            return Err(QuickLendXError::InvalidStatus);
        }

        let mut invoice = InvoiceStorage::get_invoice(env, &investment.invoice_id)
            .ok_or(QuickLendXError::InvoiceNotFound)?;
        if matches!(
            invoice.dispute_status,
            DisputeStatus::Disputed | DisputeStatus::UnderReview
        ) {
            return Err(QuickLendXError::DisputeActive);
        }

        if !InvestorVerificationStorage::is_investor_verified(env, &offer.buyer) {
            return Err(QuickLendXError::InvestorNotVerified);
        }
        require_investor_not_frozen(env, &offer.buyer)?;
        let available = get_investor_available_capacity(env, &offer.buyer)?;
        if offer.price > available {
            return Err(QuickLendXError::PerInvestorPositionCapExceeded);
        }

        let escrow = EscrowStorage::get_escrow_by_invoice(env, &investment.invoice_id)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        transfer_funds(
            env,
            &escrow.currency,
            &offer.buyer,
            &offer.seller,
            offer.price,
        )?;

        invoice.investor = Some(offer.buyer.clone());
        InvoiceStorage::update_invoice(env, &invoice);
        investment.investor = offer.buyer.clone();
        InvestmentStorage::update_investment(env, &investment);
        let mut escrow = escrow;
        escrow.investor = offer.buyer.clone();
        EscrowStorage::update_escrow(env, &escrow);

        InvestmentStorage::remove_from_investor_index(
            env,
            &offer.seller,
            investment_id,
        );
        InvestmentStorage::add_to_investor_index(
            env,
            &offer.buyer,
            investment_id,
        );
        env.storage().persistent().remove(&key);
        crate::events::emit_position_transferred(env, &offer);
        Ok(())
    })
}
