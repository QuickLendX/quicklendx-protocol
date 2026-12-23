#![cfg(test)]
//! Tests for the post-default recovery flow (issue #3422).

use crate::analytics::AnalyticsCalculator;
use crate::defaults::handle_default;
use crate::errors::QuickLendXError;
use crate::payments::{Escrow, EscrowStatus, EscrowStorage};
use crate::recovery::allocate_recovery;
use crate::storage::{InvestmentStorage, InvoiceStorage};
use crate::types::{
    Dispute, DisputeStatus, InsuranceCoverage, Investment, InvestmentStatus, Invoice,
    InvoiceCategory, InvoiceStatus, RecoveryStatus,
};
use crate::{QuickLendXContract, QuickLendXContractClient};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{token, Address, BytesN, Env, String, Vec};

const FACE: i128 = 1_200_000;
const PRINCIPAL: i128 = 1_000_000;
const CLAIM: i128 = 400_000;
const TOTAL_RECOVERABLE: i128 = FACE + CLAIM;

fn tx(env: &Env, n: u32) -> String {
    // 64-character lowercase hex accepted by `validate_transaction_hash`.
    let hex = b"0123456789abcdef";
    let mut buf = [b'0'; 64];
    let mut value = n;
    for i in (56..64).rev() {
        buf[i] = hex[(value & 0xf) as usize];
        value >>= 4;
    }
    String::from_str(env, core::str::from_utf8(&buf).unwrap())
}

struct Fixture {
    contract_id: Address,
    admin: Address,
    business: Address,
    investor: Address,
    provider: Address,
    currency: Address,
    invoice_id: BytesN<32>,
}

fn setup(env: &Env) -> (QuickLendXContractClient<'static>, Fixture) {
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.initialize_admin(&admin).unwrap();

    let business = Address::generate(env);
    let investor = Address::generate(env);
    let provider = Address::generate(env);
    let token_admin = Address::generate(env);
    let currency = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let sac = token::StellarAssetClient::new(env, &currency);
    let token_client = token::Client::new(env, &currency);
    sac.mint(&business, &5_000_000i128);
    token_client.approve(
        &business,
        &contract_id,
        &5_000_000i128,
        &(env.ledger().sequence() + 10_000),
    );

    let invoice_id = BytesN::from_array(env, &[0x42; 32]);
    let investment_id = BytesN::from_array(env, &[0x43; 32]);
    let escrow_id = BytesN::from_array(env, &[0x44; 32]);
    let now = env.ledger().timestamp();

    env.as_contract(&contract_id, || {
        let invoice = Invoice {
            id: invoice_id.clone(),
            business: business.clone(),
            amount: FACE,
            currency: currency.clone(),
            due_date: now + 100,
            status: InvoiceStatus::Funded,
            created_at: now,
            description: String::from_str(env, "recovery test invoice"),
            metadata_customer_name: None,
            metadata_customer_address: None,
            metadata_tax_id: None,
            metadata_notes: None,
            metadata_line_items: Vec::new(env),
            category: InvoiceCategory::Services,
            tags: Vec::new(env),
            funded_amount: PRINCIPAL,
            funded_at: Some(now),
            investor: Some(investor.clone()),
            settled_at: None,
            average_rating: None,
            total_ratings: 0,
            ratings: Vec::new(env),
            dispute_status: DisputeStatus::None,
            dispute: Dispute {
                created_by: business.clone(),
                created_at: 0,
                reason: String::from_str(env, ""),
                evidence: String::from_str(env, ""),
                resolution: String::from_str(env, ""),
                resolved_by: admin.clone(),
                resolved_at: 0,
                resolution_outcome: crate::types::DisputeResolution::None,
                votes: Vec::new(env),
            },
            total_paid: 0,
            payment_history: Vec::new(env),
            origination_fee_bps: None,
            late_payment_penalty_bps: None,
            early_payment_discount_bps: None,
        };
        InvoiceStorage::store_invoice(env, &invoice);

        let mut insurance = Vec::new(env);
        insurance.push_back(InsuranceCoverage {
            provider: provider.clone(),
            coverage_percentage: 40,
            coverage_amount: CLAIM,
            premium_amount: 8_000,
            active: true,
        });
        let investment = Investment {
            investment_id,
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            amount: PRINCIPAL,
            funded_at: now,
            status: InvestmentStatus::Active,
            insurance,
        };
        InvestmentStorage::store_investment(env, &investment);

        let escrow = Escrow {
            escrow_id,
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            business: business.clone(),
            amount: PRINCIPAL,
            currency: currency.clone(),
            created_at: now,
            status: EscrowStatus::Held,
        };
        EscrowStorage::store_escrow(env, &escrow);

        handle_default(env, &invoice_id).expect("default transition should succeed");
    });

    (
        client,
        Fixture {
            contract_id,
            admin,
            business,
            investor,
            provider,
            currency,
            invoice_id,
        },
    )
}

#[test]
fn test_waterfall_conservation_and_priority() {
    let env = Env::default();
    let insurer_a = Address::generate(&env);
    let insurer_b = Address::generate(&env);
    let mut remaining = Vec::new(&env);
    remaining.push_back((insurer_a.clone(), 300i128));
    remaining.push_back((insurer_b.clone(), 200i128));

    let full = allocate_recovery(&env, 700, &remaining, 1_000).unwrap();
    assert_eq!(full.applied_amount, 700);
    assert_eq!(full.insurer_payments.len(), 2);
    assert_eq!(full.insurer_payments.get(0).unwrap(), (insurer_a, 300));
    assert_eq!(full.insurer_payments.get(1).unwrap(), (insurer_b, 200));
    assert_eq!(full.investor_amount, 200);
    let mut allocated = full.investor_amount;
    for (_, paid) in full.insurer_payments.iter() {
        allocated += paid;
    }
    assert_eq!(allocated, full.applied_amount);

    let capped = allocate_recovery(&env, 5_000, &remaining, 1_000).unwrap();
    assert_eq!(capped.applied_amount, 1_500);
    assert_eq!(capped.investor_amount, 1_000);
    let mut capped_total = capped.investor_amount;
    for (_, paid) in capped.insurer_payments.iter() {
        capped_total += paid;
    }
    assert_eq!(capped_total, capped.applied_amount);
}

#[test]
fn test_recovery_after_insurance_paid_out_routes_insurer_first_then_investor() {
    let env = Env::default();
    let (client, f) = setup(&env);

    // Default paid the insurance claim and initialized the ledger.
    let ledger = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(ledger.status, RecoveryStatus::None);
    assert_eq!(ledger.insurer_claim_total, CLAIM);
    assert_eq!(ledger.investor_claim_cap, FACE);
    assert_eq!(ledger.total_recoverable, TOTAL_RECOVERABLE);

    // 500k: 400k to the insurer (subrogation), 100k to the investor.
    client.record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &tx(&env, 1));
    let ledger = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(ledger.status, RecoveryStatus::Partial);
    assert_eq!(ledger.total_recovered, 500_000);
    assert_eq!(ledger.total_insurer_recovered, CLAIM);
    assert_eq!(ledger.total_investor_recovered, 100_000);
    assert_eq!(
        ledger.insurer_claims.get(0).unwrap().recovered_amount,
        CLAIM
    );
    let token_client = token::Client::new(&env, &f.currency);
    assert_eq!(token_client.balance(&f.provider), CLAIM);
    assert_eq!(token_client.balance(&f.investor), 100_000);

    // Over-payment is capped at the remaining 1.1M and goes to the investor.
    client.record_default_recovery(&f.invoice_id, &f.business, &5_000_000i128, &tx(&env, 2));
    let ledger = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(ledger.status, RecoveryStatus::Full);
    assert_eq!(ledger.total_recovered, TOTAL_RECOVERABLE);
    assert_eq!(ledger.total_insurer_recovered, CLAIM);
    assert_eq!(ledger.total_investor_recovered, FACE);
    assert_eq!(token_client.balance(&f.provider), CLAIM);
    assert_eq!(token_client.balance(&f.investor), FACE);
    assert_eq!(
        token_client.balance(&f.business),
        5_000_000 - TOTAL_RECOVERABLE
    );

    // Full recovery rejects further payments without moving funds.
    let err = client
        .try_record_default_recovery(&f.invoice_id, &f.business, &1i128, &tx(&env, 3))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, QuickLendXError::InvalidStatus);

    // Invoice and investment remain terminal.
    let invoice = client.get_invoice(&f.invoice_id).unwrap();
    assert_eq!(invoice.status, InvoiceStatus::Defaulted);
    let investment = client.get_investment(&f.invoice_id).unwrap();
    assert_eq!(investment.status, InvestmentStatus::Defaulted);

    // Ordinary settlement paths still reject the defaulted invoice.
    let settlement_err = client
        .try_process_partial_payment(&f.invoice_id, &1_000i128, &tx(&env, 4))
        .unwrap_err()
        .unwrap();
    assert_eq!(settlement_err, QuickLendXError::InvalidStatus);
}

#[test]
fn test_replayed_transaction_id_changes_nothing() {
    let env = Env::default();
    let (client, f) = setup(&env);
    let token_client = token::Client::new(&env, &f.currency);

    let nonce = tx(&env, 5);
    client.record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &nonce);
    let before = client.get_recovery_ledger(&f.invoice_id).unwrap();
    let provider_before = token_client.balance(&f.provider);
    let investor_before = token_client.balance(&f.investor);
    let business_before = token_client.balance(&f.business);

    let err = client
        .try_record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &nonce)
        .unwrap_err()
        .unwrap();
    assert_eq!(err, QuickLendXError::DuplicateNonce);

    let after = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(after, before);
    assert_eq!(token_client.balance(&f.provider), provider_before);
    assert_eq!(token_client.balance(&f.investor), investor_before);
    assert_eq!(token_client.balance(&f.business), business_before);
}

#[test]
fn test_close_recovery_writes_off_remainder_then_pay_rejected() {
    let env = Env::default();
    let (client, f) = setup(&env);
    let token_client = token::Client::new(&env, &f.currency);

    client.record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &tx(&env, 6));
    client.close_recovery(&f.invoice_id);

    let ledger = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(ledger.status, RecoveryStatus::Closed);
    assert_eq!(ledger.total_recovered, 500_000);
    assert_eq!(ledger.written_off, TOTAL_RECOVERABLE - 500_000);
    assert!(ledger.closed_at.is_some());

    let balances = (
        token_client.balance(&f.business),
        token_client.balance(&f.investor),
        token_client.balance(&f.provider),
    );
    let err = client
        .try_record_default_recovery(&f.invoice_id, &f.business, &100_000i128, &tx(&env, 7))
        .unwrap_err()
        .unwrap();
    assert_eq!(err, QuickLendXError::InvalidStatus);
    assert_eq!(
        (
            token_client.balance(&f.business),
            token_client.balance(&f.investor),
            token_client.balance(&f.provider),
        ),
        balances
    );

    // Closing twice is rejected.
    let close_err = client
        .try_close_recovery(&f.invoice_id)
        .unwrap_err()
        .unwrap();
    assert_eq!(close_err, QuickLendXError::InvalidStatus);
}

#[test]
fn test_paused_protocol_blocks_recovery_and_close() {
    let env = Env::default();
    let (client, f) = setup(&env);
    client.pause(&f.admin);

    let pay_err = client
        .try_record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &tx(&env, 8))
        .unwrap_err()
        .unwrap();
    assert_eq!(pay_err, QuickLendXError::ContractPaused);

    let close_err = client
        .try_close_recovery(&f.invoice_id)
        .unwrap_err()
        .unwrap();
    assert_eq!(close_err, QuickLendXError::ContractPaused);

    let ledger = client.get_recovery_ledger(&f.invoice_id).unwrap();
    assert_eq!(ledger.total_recovered, 0);

    client.unpause(&f.admin);
    client.record_default_recovery(&f.invoice_id, &f.business, &500_000i128, &tx(&env, 9));
    assert_eq!(
        client
            .get_recovery_ledger(&f.invoice_id)
            .unwrap()
            .total_recovered,
        500_000
    );
}

#[test]
fn test_admin_can_record_recovery_and_analytics_report_recovered_amount() {
    let env = Env::default();
    let (client, f) = setup(&env);
    // Admin acts as payer for an off-chain collection.
    let sac = token::StellarAssetClient::new(&env, &f.currency);
    let token_client = token::Client::new(&env, &f.currency);
    sac.mint(&f.admin, &500_000i128);
    token_client.approve(
        &f.admin,
        &f.contract_id,
        &500_000i128,
        &(env.ledger().sequence() + 10_000),
    );

    client.record_default_recovery(&f.invoice_id, &f.admin, &500_000i128, &tx(&env, 10));
    assert_eq!(token_client.balance(&f.provider), CLAIM);
    assert_eq!(token_client.balance(&f.investor), 100_000);

    let metrics = env.as_contract(&f.contract_id, || {
        AnalyticsCalculator::calculate_platform_metrics(&env).unwrap()
    });
    assert_eq!(metrics.total_recovered, 500_000);
    // 500,000 / 1,600,000 = 3125 bps.
    assert_eq!(metrics.recovery_rate, 3_125);
}

#[test]
#[should_panic]
fn test_close_recovery_requires_admin_auth() {
    let env = Env::default();
    let (client, f) = setup(&env);
    env.mock_auths(&[]);
    let _ = client.close_recovery(&f.invoice_id);
}
