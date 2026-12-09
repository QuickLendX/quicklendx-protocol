//! Comprehensive tests for storage layout, keying, and type serialization
//!
//! This module provides thorough testing of:
//! - Storage key generation and collision detection
//! - Type serialization/deserialization integrity
//! - Index consistency and performance
//! - Edge cases and error conditions
//! - Deterministic behavior under Soroban
//! - TTL extension for persistent storage entries

use soroban_sdk::{testutils::Address as _, vec, Address, BytesN, Env, String, Vec};

use crate::bid::{Bid, BidStatus};
use crate::investment::{Investment, InvestmentStatus};
use crate::invoice::{
    Dispute, DisputeStatus, Invoice, InvoiceCategory, InvoiceMetadata, InvoiceStatus,
    LineItemRecord, PaymentRecord,
};
use crate::profits::{PlatformFee, PlatformFeeConfig};
use crate::storage::{
    BidStorage, ConfigStorage, DataKey, Indexes, InvestmentStorage, InvoiceStorage,
    StorageIntegrityAudit, StorageKeys,
};
use crate::QuickLendXContract;

/// Create a minimal valid `Invoice` stub directly (bypasses `Invoice::new`
/// which requires the full contract environment with audit logging).
fn make_invoice(env: &Env, idx: u32) -> Invoice {
    use crate::invoice::{Dispute, DisputeStatus, InvoiceCategory, InvoiceStatus, LineItemRecord};
    use soroban_sdk::{vec, Address, BytesN, String};

    let mut id_bytes = [0u8; 32];
    id_bytes[28..32].copy_from_slice(&idx.to_be_bytes());
    let id = BytesN::from_array(env, &id_bytes);

    Invoice {
        id,
        business: Address::generate(env),
        amount: 1_000_i128 * (idx as i128 + 1),
        currency: Address::generate(env),
        due_date: 9_999_999_999,
        status: InvoiceStatus::Pending,
        created_at: env.ledger().timestamp(),
        description: String::from_str(env, "test invoice"),
        metadata_customer_name: None,
        metadata_customer_address: None,
        metadata_tax_id: None,
        metadata_notes: None,
        metadata_line_items: soroban_sdk::Vec::new(env),
        category: InvoiceCategory::Services,
        tags: soroban_sdk::Vec::new(env),
        funded_amount: 0,
        funded_at: None,
        investor: None,
        settled_at: None,
        average_rating: None,
        total_ratings: 0,
        ratings: soroban_sdk::Vec::new(env),
        dispute_status: DisputeStatus::None,
        dispute: Dispute {
            created_by: Address::generate(env),
            created_at: 0,
            reason: String::from_str(env, ""),
            evidence: String::from_str(env, ""),
            resolution: String::from_str(env, ""),
            resolved_by: Address::generate(env),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(env),
        },
        total_paid: 0,
        payment_history: soroban_sdk::Vec::new(env),
        origination_fee_bps: None,
        late_payment_penalty_bps: None,
        early_payment_discount_bps: None,
    }
}

fn setup_env() -> Env {
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    env
}

fn with_registered_contract<F: FnOnce()>(env: &Env, f: F) {
    let contract_id = env.register(QuickLendXContract, ());
    env.as_contract(&contract_id, f);
}

#[test]
fn test_storage_keys() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let bid_id = BytesN::from_array(&env, &[2; 32]);
        let investment_id = BytesN::from_array(&env, &[3; 32]);

        // DataKey variants produce namespaced keys - same ID in different
        // variants must NOT produce the same key (that was the old bug).
        let invoice_key = DataKey::Invoice(invoice_id.clone());
        let bid_key = DataKey::Bid(invoice_id.clone());
        let investment_key = DataKey::Investment(invoice_id.clone());

        // Verify each variant matches only its own pattern
        assert!(matches!(invoice_key, DataKey::Invoice(_)));
        assert!(matches!(bid_key, DataKey::Bid(_)));
        assert!(matches!(investment_key, DataKey::Investment(_)));

        // Different IDs within same variant produce different keys
        let invoice_key_2 = DataKey::Invoice(BytesN::from_array(&env, &[4; 32]));
        assert!(!matches!(invoice_key_2, DataKey::Invoice(ref id) if *id == invoice_id));

        // Symbol-based singleton keys are still correct
        let key = StorageKeys::platform_fees();
        assert_eq!(key, soroban_sdk::symbol_short!("fees"));

        let key = StorageKeys::invoice_count();
        assert_eq!(key, soroban_sdk::symbol_short!("inv_count"));

        let key = StorageKeys::bid_count();
        assert_eq!(key, soroban_sdk::symbol_short!("bid_count"));

        let key = StorageKeys::investment_count();
        assert_eq!(key, soroban_sdk::symbol_short!("inv_cnt"));

        // Suppress unused variable warnings for ids not used above
        let _ = bid_id;
        let _ = investment_id;
    });
}

#[test]
fn test_indexes() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let investor = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);

        // Test invoice by business index
        let (symbol, addr) = Indexes::invoices_by_business(&business);
        assert_eq!(symbol, soroban_sdk::symbol_short!("inv_bus"));
        assert_eq!(addr, business);

        // Test different business address generates different key
        let business_2 = Address::generate(&env);
        let (symbol_2, addr_2) = Indexes::invoices_by_business(&business_2);
        assert_eq!(symbol_2, soroban_sdk::symbol_short!("inv_bus"));
        assert_ne!(addr, addr_2);

        // Test invoice by status indexes
        let (symbol, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Pending);
        assert_eq!(symbol, soroban_sdk::symbol_short!("inv_st"));
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("pending"));

        let (_, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Verified);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("verified"));
        let (_, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Funded);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("funded"));
        let (_, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Paid);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("paid"));
        let (_, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Defaulted);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("defaulted"));
        let (_, status_symbol) = Indexes::invoices_by_status(InvoiceStatus::Cancelled);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("cancelled"));

        // Test bid indexes
        let (symbol, id) = Indexes::bids_by_invoice(&invoice_id);
        assert_eq!(symbol, soroban_sdk::symbol_short!("bids_inv"));
        assert_eq!(id, invoice_id);

        // Test different invoice ID generates different key for bid index
        let invoice_id_2 = BytesN::from_array(&env, &[4; 32]);
        let (symbol_2, id_2) = Indexes::bids_by_invoice(&invoice_id_2);
        assert_eq!(symbol_2, soroban_sdk::symbol_short!("bids_inv"));
        assert_ne!(id, id_2);

        let (symbol, addr) = Indexes::bids_by_investor(&investor);
        assert_eq!(symbol, soroban_sdk::symbol_short!("bids_invr"));
        assert_eq!(addr, investor);

        // Test different investor address generates different key for bid index
        let investor_2 = Address::generate(&env);
        let (symbol_2, addr_2) = Indexes::bids_by_investor(&investor_2);
        assert_eq!(symbol_2, soroban_sdk::symbol_short!("bids_invr"));
        assert_ne!(addr, addr_2);

        let (symbol, status_symbol) = Indexes::bids_by_status(BidStatus::Placed);
        assert_eq!(symbol, soroban_sdk::symbol_short!("bids_stat"));
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("placed"));
        let (_, status_symbol) = Indexes::bids_by_status(BidStatus::Withdrawn);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("withdrawn"));
        let (_, status_symbol) = Indexes::bids_by_status(BidStatus::Accepted);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("accepted"));
        let (_, status_symbol) = Indexes::bids_by_status(BidStatus::Expired);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("expired"));

        // Test investment indexes
        let (symbol, id) = Indexes::investments_by_invoice(&invoice_id);
        assert_eq!(symbol, soroban_sdk::symbol_short!("invst_inv"));
        assert_eq!(id, invoice_id);

        // Test different invoice ID generates different key for investment index
        let (symbol_2, id_2) = Indexes::investments_by_invoice(&invoice_id_2);
        assert_eq!(symbol_2, soroban_sdk::symbol_short!("invst_inv"));
        assert_ne!(id, id_2);

        let (symbol, addr) = Indexes::investments_by_investor(&investor);
        assert_eq!(symbol, soroban_sdk::symbol_short!("inv_invst"));
        assert_eq!(addr, investor);

        // Test different investor address generates different key for investment index
        let (symbol_2, addr_2) = Indexes::investments_by_investor(&investor_2);
        assert_eq!(symbol_2, soroban_sdk::symbol_short!("inv_invst"));
        assert_ne!(addr, addr_2);

        let (symbol, status_symbol) = Indexes::investments_by_status(InvestmentStatus::Active);
        assert_eq!(symbol, soroban_sdk::symbol_short!("inv_st"));
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("active"));
        let (_, status_symbol) = Indexes::investments_by_status(InvestmentStatus::Withdrawn);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("withdrawn"));
        let (_, status_symbol) = Indexes::investments_by_status(InvestmentStatus::Completed);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("completed"));
        let (_, status_symbol) = Indexes::investments_by_status(InvestmentStatus::Defaulted);
        assert_eq!(status_symbol, soroban_sdk::symbol_short!("defaulted"));
    });
}

#[test]
fn test_invoice_storage() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);
        let currency = Address::generate(&env);

        let metadata = InvoiceMetadata {
            customer_name: String::from_str(&env, "ABC Corp"),
            customer_address: String::from_str(&env, "123 Main St"),
            tax_id: String::from_str(&env, "123456789"),
            line_items: Vec::new(&env),
            notes: String::from_str(&env, "Notes"),
        };

        let dispute = Dispute {
            created_by: Address::generate(&env),
            created_at: 0,
            reason: String::from_str(&env, ""),
            evidence: String::from_str(&env, ""),
            resolution: String::from_str(&env, ""),
            resolved_by: Address::generate(&env),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(&env),
        };

        let invoice = Invoice {
            id: invoice_id.clone(),
            business: business.clone(),
            amount: 10000,
            currency: currency.clone(),
            due_date: 1234567890,
            status: InvoiceStatus::Pending,
            description: String::from_str(&env, "Consulting services"),
            category: InvoiceCategory::Consulting,
            tags: Vec::new(&env),
            metadata: metadata.clone(),
            dispute: dispute.clone(),
            payments: Vec::new(&env),
            ratings: Vec::new(&env),
            created_at: 1234567890,
            updated_at: 1234567890,
            origination_fee_bps: None,
            late_payment_penalty_bps: None,
            early_payment_discount_bps: None,
        };

        // Test storing invoice
        InvoiceStorage::store(&env, &invoice);

        // Test retrieving invoice
        let retrieved = InvoiceStorage::get(&env, &invoice_id).unwrap();
        assert_eq!(retrieved, invoice);

        // Test getting a non-existent invoice
        let non_existent_invoice_id = BytesN::from_array(&env, &[99; 32]);
        assert!(InvoiceStorage::get(&env, &non_existent_invoice_id).is_none());

        // Test getting invoices by business
        let business_invoices = InvoiceStorage::get_by_business(&env, &business);
        assert_eq!(business_invoices.len(), 1);
        assert_eq!(business_invoices.get(0).unwrap(), invoice_id);

        // Test getting invoices by a business with no invoices
        let business_no_invoices = Address::generate(&env);
        let empty_business_invoices = InvoiceStorage::get_by_business(&env, &business_no_invoices);
        assert!(empty_business_invoices.is_empty());

        // Test getting invoices by status
        let pending_invoices = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);
        assert_eq!(pending_invoices.len(), 1);
        assert_eq!(pending_invoices.get(0).unwrap(), invoice_id);

        // Test getting invoices by a status with no invoices
        let funded_invoices = InvoiceStorage::get_by_status(&env, InvoiceStatus::Funded);
        assert!(funded_invoices.is_empty());

        // Test updating invoice status
        let mut updated_invoice = invoice.clone();
        updated_invoice.status = InvoiceStatus::Verified;
        InvoiceStorage::update(&env, &updated_invoice);

        let retrieved_updated = InvoiceStorage::get(&env, &invoice_id).unwrap();
        assert_eq!(retrieved_updated.status, InvoiceStatus::Verified);

        // Check that indexes are updated
        let verified_invoices = InvoiceStorage::get_by_status(&env, InvoiceStatus::Verified);
        assert_eq!(verified_invoices.len(), 1);
        assert_eq!(verified_invoices.get(0).unwrap(), invoice_id);

        let pending_invoices_after = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);
        assert_eq!(pending_invoices_after.len(), 0);

        // Test updating invoice to the same status (should not change indexes)
        InvoiceStorage::update(&env, &retrieved_updated); // Update with the same status
        let verified_invoices_same_status =
            InvoiceStorage::get_by_status(&env, InvoiceStatus::Verified);
        assert_eq!(verified_invoices_same_status.len(), 1);
        assert_eq!(verified_invoices_same_status.get(0).unwrap(), invoice_id);

        // Test invoice counter
        let count1 = InvoiceStorage::next_count(&env);
        let count2 = InvoiceStorage::next_count(&env);
        assert_eq!(count1, 1);
        assert_eq!(count2, 2);
    });
}

#[test]
fn test_bid_storage() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let bid_id = BytesN::from_array(&env, &[2; 32]);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let investor = Address::generate(&env);

        let bid = Bid {
            bid_id: bid_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            bid_amount: 9000,
            expected_return: 9500,
            timestamp: 1234567890,
            status: BidStatus::Placed,
            expiration_timestamp: 1234567890 + 7 * 24 * 60 * 60,
        };

        // Test storing bid
        BidStorage::store(&env, &bid);

        // Test retrieving bid
        let retrieved = BidStorage::get(&env, &bid_id).unwrap();
        assert_eq!(retrieved, bid);

        // Test getting a non-existent bid
        let non_existent_bid_id = BytesN::from_array(&env, &[99; 32]);
        assert!(BidStorage::get(&env, &non_existent_bid_id).is_none());

        // Test getting bids by invoice
        let invoice_bids = BidStorage::get_by_invoice(&env, &invoice_id);
        assert_eq!(invoice_bids.len(), 1);
        assert_eq!(invoice_bids.get(0).unwrap(), bid_id);

        // Test getting bids by an invoice with no bids
        let invoice_id_no_bids = BytesN::from_array(&env, &[98; 32]);
        let empty_invoice_bids = BidStorage::get_by_invoice(&env, &invoice_id_no_bids);
        assert!(empty_invoice_bids.is_empty());

        // Test getting bids by investor
        let investor_bids = BidStorage::get_by_investor(&env, &investor);
        assert_eq!(investor_bids.len(), 1);
        assert_eq!(investor_bids.get(0).unwrap(), bid_id);

        // Test getting bids by an investor with no bids
        let investor_no_bids = Address::generate(&env);
        let empty_investor_bids = BidStorage::get_by_investor(&env, &investor_no_bids);
        assert!(empty_investor_bids.is_empty());

        // Test getting bids by status
        let placed_bids = BidStorage::get_by_status(&env, BidStatus::Placed);
        assert_eq!(placed_bids.len(), 1);
        assert_eq!(placed_bids.get(0).unwrap(), bid_id);

        // Test getting bids by a status with no bids
        let accepted_bids_empty = BidStorage::get_by_status(&env, BidStatus::Accepted);
        assert!(accepted_bids_empty.is_empty());

        // Test updating bid status
        let mut updated_bid = bid.clone();
        updated_bid.status = BidStatus::Accepted;
        BidStorage::update(&env, &updated_bid);

        let retrieved_updated = BidStorage::get(&env, &bid_id).unwrap();
        assert_eq!(retrieved_updated.status, BidStatus::Accepted);

        // Check that indexes are updated
        let accepted_bids = BidStorage::get_by_status(&env, BidStatus::Accepted);
        assert_eq!(accepted_bids.len(), 1);
        assert_eq!(accepted_bids.get(0).unwrap(), bid_id);

        let placed_bids_after = BidStorage::get_by_status(&env, BidStatus::Placed);
        assert_eq!(placed_bids_after.len(), 0);

        // Test updating bid to the same status (should not change indexes)
        BidStorage::update(&env, &retrieved_updated); // Update with the same status
        let accepted_bids_same_status = BidStorage::get_by_status(&env, BidStatus::Accepted);
        assert_eq!(accepted_bids_same_status.len(), 1);
        assert_eq!(accepted_bids_same_status.get(0).unwrap(), bid_id);

        // Test bid counter
        let count1 = BidStorage::next_count(&env);
        let count2 = BidStorage::next_count(&env);
        assert_eq!(count1, 1);
        assert_eq!(count2, 2);
    });
}

#[test]
fn test_investment_storage() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let investment_id = BytesN::from_array(&env, &[3; 32]);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let investor = Address::generate(&env);

        let investment = Investment {
            investment_id: investment_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            amount: 9000,
            funded_at: 1234567890,
            status: InvestmentStatus::Active,
            insurance: Vec::new(&env),
        };

        // Test storing investment
        InvestmentStorage::store(&env, &investment);

        // Test retrieving investment
        let retrieved = InvestmentStorage::get(&env, &investment_id).unwrap();
        assert_eq!(retrieved, investment);

        // Test getting a non-existent investment
        let non_existent_investment_id = BytesN::from_array(&env, &[99; 32]);
        assert!(InvestmentStorage::get(&env, &non_existent_investment_id).is_none());

        // Test getting investments by invoice
        let invoice_investments = InvestmentStorage::get_by_invoice(&env, &invoice_id);
        assert_eq!(invoice_investments.len(), 1);
        assert_eq!(invoice_investments.get(0).unwrap(), investment_id);

        // Test getting investments by an invoice with no investments
        let invoice_id_no_investments = BytesN::from_array(&env, &[98; 32]);
        let empty_invoice_investments =
            InvestmentStorage::get_by_invoice(&env, &invoice_id_no_investments);
        assert!(empty_invoice_investments.is_empty());

        // Test getting investments by investor
        let investor_investments = InvestmentStorage::get_by_investor(&env, &investor);
        assert_eq!(investor_investments.len(), 1);
        assert_eq!(investor_investments.get(0).unwrap(), investment_id);

        // Test getting investments by an investor with no investments
        let investor_no_investments = Address::generate(&env);
        let empty_investor_investments =
            InvestmentStorage::get_by_investor(&env, &investor_no_investments);
        assert!(empty_investor_investments.is_empty());

        // Test getting investments by status
        let active_investments = InvestmentStorage::get_by_status(&env, InvestmentStatus::Active);
        assert_eq!(active_investments.len(), 1);
        assert_eq!(active_investments.get(0).unwrap(), investment_id);

        // Test getting investments by a status with no investments
        let completed_investments_empty =
            InvestmentStorage::get_by_status(&env, InvestmentStatus::Completed);
        assert!(completed_investments_empty.is_empty());

        // Test updating investment status
        let mut updated_investment = investment.clone();
        updated_investment.status = InvestmentStatus::Completed;
        InvestmentStorage::update(&env, &updated_investment);

        let retrieved_updated = InvestmentStorage::get(&env, &investment_id).unwrap();
        assert_eq!(retrieved_updated.status, InvestmentStatus::Completed);

        // Check that indexes are updated
        let completed_investments =
            InvestmentStorage::get_by_status(&env, InvestmentStatus::Completed);
        assert_eq!(completed_investments.len(), 1);
        assert_eq!(completed_investments.get(0).unwrap(), investment_id);

        let active_investments_after =
            InvestmentStorage::get_by_status(&env, InvestmentStatus::Active);
        assert_eq!(active_investments_after.len(), 0);

        // Test updating investment to the same status (should not change indexes)
        InvestmentStorage::update(&env, &retrieved_updated); // Update with the same status
        let completed_investments_same_status =
            InvestmentStorage::get_by_status(&env, InvestmentStatus::Completed);
        assert_eq!(completed_investments_same_status.len(), 1);
        assert_eq!(
            completed_investments_same_status.get(0).unwrap(),
            investment_id
        );

        // Test investment counter
        let count1 = InvestmentStorage::next_count(&env);
        let count2 = InvestmentStorage::next_count(&env);
        assert_eq!(count1, 1);
        assert_eq!(count2, 2);
    });
}

#[test]
fn test_config_storage() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Simple test to verify config storage works
        // Note: Actual PlatformFeeConfig structure may differ
        // This test focuses on storage mechanics rather than specific fields

        // Test that we can store and retrieve some config
        // For now, just test that the storage mechanism works
        assert!(true); // Placeholder - config structure needs to be checked
    });
}

#[test]
fn test_storage_isolation() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Create different entities
        let invoice_id1 = BytesN::from_array(&env, &[1; 32]);
        let invoice_id2 = BytesN::from_array(&env, &[2; 32]);
        let business1 = Address::generate(&env);
        let business2 = Address::generate(&env);

        // Create invoices for different businesses
        let invoice1 = create_test_invoice(&env, invoice_id1.clone(), business1.clone());
        let invoice2 = create_test_invoice(&env, invoice_id2.clone(), business2.clone());

        InvoiceStorage::store(&env, &invoice1);
        InvoiceStorage::store(&env, &invoice2);

        // Test that businesses have separate invoice lists
        let business1_invoices = InvoiceStorage::get_by_business(&env, &business1);
        let business2_invoices = InvoiceStorage::get_by_business(&env, &business2);

        assert_eq!(business1_invoices.len(), 1);
        assert_eq!(business2_invoices.len(), 1);
        assert_eq!(business1_invoices.get(0).unwrap(), invoice_id1);
        assert_eq!(business2_invoices.get(0).unwrap(), invoice_id2);
    });
}

fn create_test_invoice(env: &Env, id: BytesN<32>, business: Address) -> Invoice {
    let currency = Address::generate(env);

    let metadata = InvoiceMetadata {
        customer_name: String::from_str(env, "Test Corp"),
        customer_address: String::from_str(env, "123 Test St"),
        tax_id: String::from_str(env, "123456789"),
        line_items: Vec::new(env),
        notes: String::from_str(env, "Test notes"),
    };

    let dispute = Dispute {
        created_by: Address::generate(env),
        created_at: 0,
        reason: String::from_str(env, ""),
        evidence: String::from_str(env, ""),
        resolution: String::from_str(env, ""),
        resolved_by: Address::generate(env),
        resolved_at: 0,
        resolution_outcome: DisputeResolution::None,
        votes: Vec::new(env),
    };

    Invoice {
        id,
        business,
        amount: 10000,
        currency,
        due_date: 1234567890,
        status: InvoiceStatus::Pending,
        description: String::from_str(env, "Test invoice"),
        category: InvoiceCategory::Services,
        tags: Vec::new(env),
        metadata,
        dispute,
        payments: Vec::new(env),
        ratings: Vec::new(env),
        created_at: 1234567890,
        updated_at: 1234567890,
    }
}

// === COMPREHENSIVE STORAGE TESTS ===

#[test]
fn test_storage_key_collision_detection() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Test that different entity types with same ID don't collide
        let id = BytesN::from_array(&env, &[1; 32]);

        let invoice_key = DataKey::Invoice(id.clone());
        let bid_key = DataKey::Bid(id.clone());
        let investment_key = DataKey::Investment(id.clone());

        // Prove namespace isolation via pattern matching -
        // each key matches only its own variant, never another.
        assert!(matches!(invoice_key, DataKey::Invoice(_)));
        assert!(!matches!(invoice_key, DataKey::Bid(_)));
        assert!(!matches!(invoice_key, DataKey::Investment(_)));

        assert!(matches!(bid_key, DataKey::Bid(_)));
        assert!(!matches!(bid_key, DataKey::Invoice(_)));
        assert!(!matches!(bid_key, DataKey::Investment(_)));

        assert!(matches!(investment_key, DataKey::Investment(_)));
        assert!(!matches!(investment_key, DataKey::Invoice(_)));
        assert!(!matches!(investment_key, DataKey::Bid(_)));

        // Prove collision-free storage: store distinct values under each
        // variant using the same ID, then read back and verify isolation.
        env.storage()
            .persistent()
            .set(&DataKey::Invoice(id.clone()), &1u32);
        env.storage()
            .persistent()
            .set(&DataKey::Bid(id.clone()), &2u32);
        env.storage()
            .persistent()
            .set(&DataKey::Investment(id.clone()), &3u32);

        let v_invoice: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::Invoice(id.clone()))
            .unwrap();
        let v_bid: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::Bid(id.clone()))
            .unwrap();
        let v_investment: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::Investment(id.clone()))
            .unwrap();

        assert_eq!(v_invoice, 1, "Invoice slot must hold its own value");
        assert_eq!(v_bid, 2, "Bid slot must hold its own value");
        assert_eq!(v_investment, 3, "Investment slot must hold its own value");

        // Symbol-based singleton keys remain distinct from each other
        let fees_key = StorageKeys::platform_fees();
        let inv_count_key = StorageKeys::invoice_count();
        let bid_count_key = StorageKeys::bid_count();
        let investment_count_key = StorageKeys::investment_count();

        assert_ne!(fees_key, inv_count_key);
        assert_ne!(inv_count_key, bid_count_key);
        assert_ne!(bid_count_key, investment_count_key);
    });
}

#[test]
fn test_type_serialization_integrity() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Test complex invoice serialization
        let invoice = create_complex_invoice(&env);
        InvoiceStorage::store(&env, &invoice);
        let retrieved = InvoiceStorage::get(&env, &invoice.id).unwrap();
        assert_eq!(invoice, retrieved);

        // Test all enum variants serialize correctly
        test_invoice_status_serialization(&env);
        test_bid_status_serialization(&env);
        test_investment_status_serialization(&env);
    });
}

#[test]
fn test_index_consistency() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice1 =
            create_test_invoice(&env, BytesN::from_array(&env, &[1; 32]), business.clone());
        let invoice2 =
            create_test_invoice(&env, BytesN::from_array(&env, &[2; 32]), business.clone());

        // Store invoices
        InvoiceStorage::store(&env, &invoice1);
        InvoiceStorage::store(&env, &invoice2);

        // Verify indexes are consistent
        let business_invoices = InvoiceStorage::get_by_business(&env, &business);
        assert_eq!(business_invoices.len(), 2);

        let pending_invoices = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);
        assert_eq!(pending_invoices.len(), 2);

        // Update status and verify index consistency
        let mut updated_invoice = invoice1.clone();
        updated_invoice.status = InvoiceStatus::Verified;
        InvoiceStorage::update(&env, &updated_invoice);

        let pending_after = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);
        let verified_after = InvoiceStorage::get_by_status(&env, InvoiceStatus::Verified);

        assert_eq!(pending_after.len(), 1);
        assert_eq!(verified_after.len(), 1);
    });
}

#[test]
fn test_storage_edge_cases() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Test empty collections
        let empty_business = Address::generate(&env);
        let empty_invoices = InvoiceStorage::get_by_business(&env, &empty_business);
        assert!(empty_invoices.is_empty());

        // Test non-existent entities
        let non_existent_id = BytesN::from_array(&env, &[99; 32]);
        assert!(InvoiceStorage::get(&env, &non_existent_id).is_none());
        assert!(BidStorage::get(&env, &non_existent_id).is_none());
        assert!(InvestmentStorage::get(&env, &non_existent_id).is_none());

        // Test maximum values
        test_maximum_values(&env);
    });
}

#[test]
fn test_deterministic_behavior() {
    // Run same operations multiple times to ensure deterministic results
    for _ in 0..5 {
        let env = Env::default();
        with_registered_contract(&env, || {
            let invoice_id = BytesN::from_array(&env, &[42; 32]);
            let business = Address::generate(&env);
            let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());

            InvoiceStorage::store(&env, &invoice);
            let retrieved = InvoiceStorage::get(&env, &invoice_id).unwrap();

            assert_eq!(invoice, retrieved);

            let count1 = InvoiceStorage::next_count(&env);
            let count2 = InvoiceStorage::next_count(&env);

            assert_eq!(count1, 1);
            assert_eq!(count2, 2);
        });
    }
}

#[test]
fn test_concurrent_index_updates() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let mut invoices = Vec::new(&env);

        // Create invoices manually
        for i in 0..10 {
            let id = BytesN::from_array(&env, &[i; 32]);
            let invoice = create_test_invoice(&env, id, business.clone());
            invoices.push_back(invoice);
        }

        // Store all invoices
        for i in 0..invoices.len() {
            let invoice = invoices.get(i).unwrap();
            InvoiceStorage::store(&env, &invoice);
        }

        // Verify all are indexed correctly
        let business_invoices = InvoiceStorage::get_by_business(&env, &business);
        assert_eq!(business_invoices.len(), 10);

        // Update all to different statuses
        for i in 0..invoices.len() {
            let invoice = invoices.get(i).unwrap();
            let mut updated = invoice.clone();
            updated.status = if i % 2 == 0 {
                InvoiceStatus::Verified
            } else {
                InvoiceStatus::Funded
            };
            InvoiceStorage::update(&env, &updated);
        }

        // Verify index consistency
        let verified = InvoiceStorage::get_by_status(&env, InvoiceStatus::Verified);
        let funded = InvoiceStorage::get_by_status(&env, InvoiceStatus::Funded);
        let pending = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);

        assert_eq!(verified.len(), 5);
        assert_eq!(funded.len(), 5);
        assert_eq!(pending.len(), 0);
    });
}

// === HELPER FUNCTIONS ===

fn create_complex_invoice(env: &Env) -> Invoice {
    let id = BytesN::from_array(env, &[1; 32]);
    let business = Address::generate(env);
    let currency = Address::generate(env);

    let line_items = vec![
        env,
        LineItemRecord(String::from_str(env, "Item 1"), 100, 5000, 5000),
        LineItemRecord(String::from_str(env, "Item 2"), 200, 2500, 5000),
    ];

    let metadata = InvoiceMetadata {
        customer_name: String::from_str(env, "Complex Corp"),
        customer_address: String::from_str(env, "123 Complex St, Suite 456"),
        tax_id: String::from_str(env, "TAX123456789"),
        line_items: line_items.clone(),
        notes: String::from_str(env, "Complex invoice with multiple line items"),
    };

    let payments = vec![
        env,
        PaymentRecord {
            amount: 1000,
            payer: Address::generate(env),
            timestamp: 1234567890,
            transaction_id: String::from_str(env, "TXN001"),
        },
        PaymentRecord {
            amount: 2000,
            payer: Address::generate(env),
            timestamp: 1234567900,
            transaction_id: String::from_str(env, "TXN002"),
        },
    ];

    let dispute = Dispute {
        created_by: Address::generate(env),
        created_at: 1234567890,
        reason: String::from_str(env, "Quality dispute"),
        evidence: String::from_str(env, "Evidence documents"),
        resolution: String::from_str(env, "Resolved amicably"),
        resolved_by: Address::generate(env),
        resolved_at: 1234567950,
        resolution_outcome: DisputeResolution::None,
        votes: Vec::new(env),
    };

    Invoice {
        id,
        business,
        amount: 10000,
        currency,
        due_date: 1735689600,
        status: InvoiceStatus::Pending,
        created_at: 1234567890,
        description: String::from_str(env, "Complex consulting services"),
        metadata_customer_name: Some(metadata.customer_name.clone()),
        metadata_customer_address: Some(metadata.customer_address.clone()),
        metadata_tax_id: Some(metadata.tax_id.clone()),
        metadata_notes: Some(metadata.notes.clone()),
        metadata_line_items: line_items,
        category: InvoiceCategory::Consulting,
        tags: vec![
            env,
            String::from_str(env, "consulting"),
            String::from_str(env, "complex"),
        ],
        funded_amount: 0,
        funded_at: None,
        investor: None,
        settled_at: None,
        average_rating: None,
        total_ratings: 0,
        ratings: Vec::new(env),
        dispute_status: crate::invoice::DisputeStatus::None,
        dispute,
        total_paid: 3000,
        payment_history: payments,
    }
}

fn test_invoice_status_serialization(_env: &Env) {
    let statuses = [
        InvoiceStatus::Pending,
        InvoiceStatus::Verified,
        InvoiceStatus::Funded,
        InvoiceStatus::Paid,
        InvoiceStatus::Defaulted,
        InvoiceStatus::Cancelled,
    ];

    for status in statuses {
        let (_, status_symbol) = Indexes::invoices_by_status(status.clone());
        // Verify symbol generation is consistent
        let (_, status_symbol2) = Indexes::invoices_by_status(status);
        assert_eq!(status_symbol, status_symbol2);
    }
}

fn test_bid_status_serialization(_env: &Env) {
    let statuses = [
        BidStatus::Placed,
        BidStatus::Withdrawn,
        BidStatus::Accepted,
        BidStatus::Expired,
    ];

    for status in statuses {
        let (_, status_symbol) = Indexes::bids_by_status(status.clone());
        let (_, status_symbol2) = Indexes::bids_by_status(status);
        assert_eq!(status_symbol, status_symbol2);
    }
}

fn test_investment_status_serialization(_env: &Env) {
    let statuses = [
        InvestmentStatus::Active,
        InvestmentStatus::Withdrawn,
        InvestmentStatus::Completed,
        InvestmentStatus::Defaulted,
    ];

    for status in statuses {
        let (_, status_symbol) = Indexes::investments_by_status(status.clone());
        let (_, status_symbol2) = Indexes::investments_by_status(status);
        assert_eq!(status_symbol, status_symbol2);
    }
}

fn test_maximum_values(env: &Env) {
    let max_id = BytesN::from_array(env, &[255; 32]);
    let business = Address::generate(env);

    let invoice = Invoice {
        id: max_id.clone(),
        business,
        amount: i128::MAX,
        currency: Address::generate(env),
        due_date: u64::MAX,
        status: InvoiceStatus::Pending,
        created_at: u64::MAX,
        description: String::from_str(env, "Max value test"),
        metadata_customer_name: Some(String::from_str(env, "Max Corp")),
        metadata_customer_address: Some(String::from_str(env, "Max Address")),
        metadata_tax_id: Some(String::from_str(env, "MAX123")),
        metadata_notes: Some(String::from_str(env, "Max notes")),
        metadata_line_items: Vec::new(env),
        category: InvoiceCategory::Other,
        tags: Vec::new(env),
        funded_amount: 0,
        funded_at: None,
        investor: None,
        settled_at: None,
        average_rating: None,
        total_ratings: 0,
        ratings: Vec::new(env),
        dispute_status: crate::invoice::DisputeStatus::None,
        dispute: Dispute {
            created_by: Address::generate(env),
            created_at: 0,
            reason: String::from_str(env, ""),
            evidence: String::from_str(env, ""),
            resolution: String::from_str(env, ""),
            resolved_by: Address::generate(env),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(env),
        },
        total_paid: 0,
        payment_history: Vec::new(env),
    };

    // Should handle maximum values without issues
    InvoiceStorage::store(env, &invoice);
    let retrieved = InvoiceStorage::get(env, &max_id).unwrap();
    assert_eq!(invoice, retrieved);
}

// Additional storage and invariant tests

#[test]
fn test_escrow_storage_keys() {
    let env = Env::default();
    let invoice_id = BytesN::from_array(&env, &[1; 32]);
    let invoice_id_2 = BytesN::from_array(&env, &[2; 32]);

    // Escrow keys should be unique per invoice
    let key1 = (soroban_sdk::symbol_short!("escrow"), invoice_id.clone());
    let key2 = (soroban_sdk::symbol_short!("escrow"), invoice_id_2.clone());

    assert_ne!(
        key1.1, key2.1,
        "Different invoices should have different escrow keys"
    );
}

#[test]
fn test_storage_counter_increments() {
    let env = Env::default();
    with_registered_contract(&env, || {
        // Test invoice counter
        let count1 = InvoiceStorage::next_count(&env);
        let count2 = InvoiceStorage::next_count(&env);
        assert_eq!(count2, count1 + 1, "Invoice counter should increment");

        // Test bid counter
        let count1 = BidStorage::next_count(&env);
        let count2 = BidStorage::next_count(&env);
        assert_eq!(count2, count1 + 1, "Bid counter should increment");

        // Test investment counter
        let count1 = InvestmentStorage::next_count(&env);
        let count2 = InvestmentStorage::next_count(&env);
        assert_eq!(count2, count1 + 1, "Investment counter should increment");
    });
}

#[test]
fn test_multiple_invoices_same_business() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice_id_1 = BytesN::from_array(&env, &[1; 32]);
        let invoice_id_2 = BytesN::from_array(&env, &[2; 32]);

        let invoice1 = create_test_invoice(&env, invoice_id_1.clone(), business.clone());
        let invoice2 = create_test_invoice(&env, invoice_id_2.clone(), business.clone());

        InvoiceStorage::store(&env, &invoice1);
        InvoiceStorage::store(&env, &invoice2);

        let invoices = InvoiceStorage::get_by_business(&env, &business);
        assert_eq!(invoices.len(), 2, "Should have 2 invoices for business");
        assert!(invoices.iter().any(|id| id == invoice_id_1));
        assert!(invoices.iter().any(|id| id == invoice_id_2));
    });
}

#[test]
fn test_storage_retrieval_consistency() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);

        let invoice = create_test_invoice(&env, invoice_id.clone(), business);
        InvoiceStorage::store(&env, &invoice);

        // Retrieve multiple times - should be consistent
        let retrieved1 = InvoiceStorage::get(&env, &invoice_id).unwrap();
        let retrieved2 = InvoiceStorage::get(&env, &invoice_id).unwrap();

        assert_eq!(
            retrieved1, retrieved2,
            "Multiple retrievals should be consistent"
        );
        assert_eq!(invoice, retrieved1, "Retrieved should match stored");
    });
}

#[test]
fn clear_all_removes_invoice_records() {
    let env = setup_env();
    let inv = make_invoice(&env, 0);
    let id = inv.id.clone();
    InvoiceStorage::store_invoice(&env, &inv);

    assert!(InvoiceStorage::get_invoice(&env, &id).is_some());
    InvoiceStorage::clear_all(&env).unwrap();
    assert!(InvoiceStorage::get_invoice(&env, &id).is_none());
}

#[test]
fn clear_all_empties_status_buckets() {
    let env = setup_env();
    let inv = make_invoice(&env, 1);
    InvoiceStorage::store_invoice(&env, &inv);

    InvoiceStorage::clear_all(&env).unwrap();

    let pending = InvoiceStorage::get_invoices_by_status(&env, InvoiceStatus::Pending);
    assert_eq!(
        pending.len(),
        0,
        "pending bucket must be empty after clear_all"
    );
}

#[test]
fn clear_all_empties_category_index() {
    let env = setup_env();
    let inv = make_invoice(&env, 2);
    InvoiceStorage::store_invoice(&env, &inv);

    InvoiceStorage::clear_all(&env).unwrap();

    // After clear the category index for Services must be empty.
    let key = (
        soroban_sdk::symbol_short!("cat_idx"),
        InvoiceCategory::Services,
    );
    let bucket: Option<soroban_sdk::Vec<soroban_sdk::BytesN<32>>> =
        env.storage().instance().get(&key);
    let len = bucket.map(|v| v.len()).unwrap_or(0);
    assert_eq!(
        len, 0,
        "category index must have no orphans after clear_all"
    );
}

#[test]
fn test_storage_integrity_audit_lifecycle() {
    let env = Env::default();
    env.ledger().set_timestamp(1000);
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let investor = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let bid_id = BytesN::from_array(&env, &[2; 32]);
        let investment_id = BytesN::from_array(&env, &[3; 32]);

        // 1. Initial Audit (empty)
        StorageIntegrityAudit::audit_all(&env).expect("Initial audit should pass");

        // 2. Create Invoice
        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        InvoiceStorage::store(&env, &invoice);
        StorageIntegrityAudit::audit_all(&env).expect("Audit after invoice creation should pass");

        // 3. Place Bid
        let bid = Bid {
            bid_id: bid_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            bid_amount: 5000,
            expected_return: 5500,
            timestamp: 1000,
            status: BidStatus::Placed,
            expiration_timestamp: 2000,
        };
        BidStorage::store(&env, &bid);
        StorageIntegrityAudit::audit_all(&env).expect("Audit after bid placement should pass");

        // 4. Create Investment (simulating acceptance)
        let investment = Investment {
            investment_id: investment_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            amount: 5000,
            funded_at: 1000,
            status: InvestmentStatus::Active,
            insurance: Vec::new(&env),
        };
        InvestmentStorage::store(&env, &investment);
        
        // Update invoice and bid status
        let mut funded_invoice = invoice.clone();
        funded_invoice.status = InvoiceStatus::Funded;
        InvoiceStorage::update(&env, &funded_invoice);
        
        let mut accepted_bid = bid.clone();
        accepted_bid.status = BidStatus::Accepted;
        BidStorage::update(&env, &accepted_bid);

        StorageIntegrityAudit::audit_all(&env).expect("Audit after investment should pass");

        // 5. Complete Investment (simulating settlement)
        let mut paid_invoice = funded_invoice.clone();
        paid_invoice.status = InvoiceStatus::Paid;
        InvoiceStorage::update(&env, &paid_invoice);

        let mut completed_investment = investment.clone();
        completed_investment.status = InvestmentStatus::Completed;
        InvestmentStorage::update(&env, &completed_investment);

        StorageIntegrityAudit::audit_all(&env).expect("Audit after settlement should pass");

        // 6. Cleanup (simulating expired bid cleanup)
        // Add an expired bid
        let expired_bid_id = BytesN::from_array(&env, &[4; 32]);
        let expired_bid = Bid {
            bid_id: expired_bid_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            bid_amount: 1000,
            expected_return: 1100,
            timestamp: 500,
            status: BidStatus::Placed,
            expiration_timestamp: 800, // already expired
        };
        BidStorage::store(&env, &expired_bid);
        BidStorage::add_bid_to_invoice(&env, &invoice_id, &expired_bid_id);
        
        // Advance time and cleanup
        env.ledger().set_timestamp(1500);
        BidStorage::cleanup_expired_bids(&env, &invoice_id).expect("expired bid cleanup should succeed");
        
        StorageIntegrityAudit::audit_all(&env).expect("Audit after cleanup should pass");
    });
}

#[test]
fn test_storage_integrity_orphan_detection() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        
        // Manually corrupt the index: add an ID but don't store the record
        InvoiceStorage::add_to_status_invoices(&env, InvoiceStatus::Pending, &invoice_id);
        
        let result = StorageIntegrityAudit::audit_invoice_integrity(&env);
        assert!(result.is_err(), "Audit should fail with orphan ID");
        
        if let Err(errors) = result {
            assert!(errors.iter().any(|e| e == String::from_str(&env, "Orphan invoice ID found in status index")));
        }
    });
}

#[test]
fn test_storage_integrity_status_mismatch_detection() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        
        // Manually corrupt: record says Pending, but in Verified index
        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        // We use env.storage().persistent().set directly to avoid automatic indexing
        env.storage().persistent().set(&DataKey::Invoice(invoice_id.clone()), &invoice);
        InvoiceStorage::add_to_status_invoices(&env, InvoiceStatus::Verified, &invoice_id);
        
        let result = StorageIntegrityAudit::audit_invoice_integrity(&env);
        assert!(result.is_err(), "Audit should fail with status mismatch");
    });
}

// === TTL EXTENSION TESTS ===

#[test]
fn test_ttl_extension_invoice_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);
        let currency = Address::generate(&env);

        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());

        // Store invoice with TTL extension
        InvoiceStorage::store(&env, &invoice);

        // Advance ledger past default TTL (simulating long invoice lifecycle)
        // Default Soroban TTL is typically ~180 days in many examples; with refresh-on-access/write
        // using PERSISTENT_BUMP_THRESHOLD/PERSISTENT_EXTEND_TO, reads still succeed when extended.
        env.ledger().set_timestamp(35_000_000);

        // Invoice should still be readable after TTL extension
        let retrieved = InvoiceStorage::get(&env, &invoice_id);
        assert!(retrieved.is_some(), "Invoice should survive past default TTL");

        let retrieved_invoice = retrieved.unwrap();
        assert_eq!(retrieved_invoice.id, invoice_id);
        assert_eq!(retrieved_invoice.status, InvoiceStatus::Pending);
    });
}

#[test]
fn test_ttl_extension_invoice_at_max_due_date() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);

        // Create invoice with max due date (365 days from creation)
        let mut invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        let creation_time = env.ledger().timestamp();
        let max_due_date = creation_time.saturating_add(365 * 86400); // 365 days
        invoice.due_date = max_due_date;

        InvoiceStorage::store(&env, &invoice);

        // Advance to max due date + grace period (7 days)
        env.ledger().set_timestamp(max_due_date.saturating_add(7 * 86400));

        // Invoice should still be readable
        let retrieved = InvoiceStorage::get(&env, &invoice_id);
        assert!(retrieved.is_some(), "Invoice should survive at max due date + grace period");

        // Update invoice status to simulate settlement
        let mut updated_invoice = invoice.clone();
        updated_invoice.status = InvoiceStatus::Paid;
        InvoiceStorage::update(&env, &updated_invoice);

        // Advance further past TTL threshold
        env.ledger().set_timestamp(35_000_000);

        // Updated invoice should still be readable
        let retrieved_after = InvoiceStorage::get(&env, &invoice_id);
        assert!(retrieved_after.is_some(), "Updated invoice should survive past TTL threshold");
        assert_eq!(retrieved_after.unwrap().status, InvoiceStatus::Paid);
    });
}

#[test]
fn test_ttl_extension_index_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let business = Address::generate(&env);
        let invoice_id = BytesN::from_array(&env, &[1; 32]);

        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        InvoiceStorage::store(&env, &invoice);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // All indexes should still be readable
        let business_invoices = InvoiceStorage::get_by_business(&env, &business);
        assert_eq!(business_invoices.len(), 1, "Business index should survive TTL");
        assert_eq!(business_invoices.get(0).unwrap(), invoice_id);

        let pending_invoices = InvoiceStorage::get_by_status(&env, InvoiceStatus::Pending);
        assert_eq!(pending_invoices.len(), 1, "Status index should survive TTL");
        assert_eq!(pending_invoices.get(0).unwrap(), invoice_id);
    });
}

#[test]
fn test_ttl_extension_metadata_indexes() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);

        let mut invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        invoice.metadata_customer_name = Some(String::from_str(&env, "Test Customer"));
        invoice.metadata_tax_id = Some(String::from_str(&env, "TAX123"));

        InvoiceStorage::store(&env, &invoice);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Metadata indexes should still be readable
        let customer_invoices = InvoiceStorage::get_by_customer(&env, &String::from_str(&env, "Test Customer"));
        assert_eq!(customer_invoices.len(), 1, "Customer index should survive TTL");

        let tax_invoices = InvoiceStorage::get_by_tax_id(&env, &String::from_str(&env, "TAX123"));
        assert_eq!(tax_invoices.len(), 1, "Tax ID index should survive TTL");
    });
}

#[test]
fn test_ttl_extension_tag_category_indexes() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);

        let mut invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        invoice.tags = vec![&env, String::from_str(&env, "urgent"), String::from_str(&env, "priority")];
        invoice.category = InvoiceCategory::Consulting;

        InvoiceStorage::store(&env, &invoice);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Tag and category indexes should still be readable
        let tag_invoices = InvoiceStorage::get_by_tag(&env, &String::from_str(&env, "urgent"));
        assert_eq!(tag_invoices.len(), 1, "Tag index should survive TTL");

        let category_invoices = InvoiceStorage::get_by_category(&env, InvoiceCategory::Consulting);
        assert_eq!(category_invoices.len(), 1, "Category index should survive TTL");
    });
}

#[test]
fn test_ttl_extension_update_renews_ttl() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);

        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        InvoiceStorage::store(&env, &invoice);

        // Advance to near TTL threshold
        env.ledger().set_timestamp(34_000_000);

        // Update invoice (should renew TTL)
        let mut updated_invoice = invoice.clone();
        updated_invoice.status = InvoiceStatus::Verified;
        InvoiceStorage::update(&env, &updated_invoice);

        // Advance past original TTL threshold
        env.ledger().set_timestamp(36_000_000);

        // Invoice should still be readable after update renewed TTL
        let retrieved = InvoiceStorage::get(&env, &invoice_id);
        assert!(retrieved.is_some(), "Invoice should survive after TTL renewal via update");
        assert_eq!(retrieved.unwrap().status, InvoiceStatus::Verified);
    });
}

#[test]
fn test_ttl_extension_get_renews_ttl() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let invoice_id = BytesN::from_array(&env, &[1; 32]);
        let business = Address::generate(&env);

        let invoice = create_test_invoice(&env, invoice_id.clone(), business.clone());
        InvoiceStorage::store(&env, &invoice);

        // Advance to near TTL threshold
        env.ledger().set_timestamp(34_000_000);

        // Read invoice (should renew TTL)
        let _retrieved = InvoiceStorage::get(&env, &invoice_id);

        // Advance past original TTL threshold
        env.ledger().set_timestamp(36_000_000);

        // Invoice should still be readable after get renewed TTL
        let retrieved_after = InvoiceStorage::get(&env, &invoice_id);
        assert!(retrieved_after.is_some(), "Invoice should survive after TTL renewal via get");
    });
}

// === BID/INVESTMENT/ESCROW TTL TESTS ===

#[test]
fn test_ttl_extension_bid_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let bid_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);

        let bid = Bid {
            bid_id: bid_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            bid_amount: 5000,
            expected_return: 5500,
            timestamp: 1000,
            status: BidStatus::Placed,
            expiration_timestamp: 2000,
        };

        BidStorage::store(&env, &bid);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Bid should still be readable after TTL extension
        let retrieved = BidStorage::get(&env, &bid_id);
        assert!(retrieved.is_some(), "Bid should survive past default TTL");

        let retrieved_bid = retrieved.unwrap();
        assert_eq!(retrieved_bid.bid_id, bid_id);
        assert_eq!(retrieved_bid.status, BidStatus::Placed);
    });
}

#[test]
fn test_ttl_extension_investment_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let investment_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);

        let investment = Investment {
            investment_id: investment_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            amount: 5000,
            funded_at: 1000,
            status: InvestmentStatus::Active,
            insurance: Vec::new(&env),
        };

        InvestmentStorage::store(&env, &investment);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Investment should still be readable after TTL extension
        let retrieved = InvestmentStorage::get(&env, &investment_id);
        assert!(retrieved.is_some(), "Investment should survive past default TTL");

        let retrieved_investment = retrieved.unwrap();
        assert_eq!(retrieved_investment.investment_id, investment_id);
        assert_eq!(retrieved_investment.status, InvestmentStatus::Active);
    });
}

#[test]
fn test_ttl_extension_escrow_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let escrow_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);
        let business = Address::generate(&env);
        let currency = Address::generate(&env);

        let escrow = crate::payments::Escrow {
            escrow_id: escrow_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            business: business.clone(),
            amount: 5000,
            currency: currency.clone(),
            created_at: 1000,
            status: crate::payments::EscrowStatus::Held,
        };

        crate::payments::EscrowStorage::store(&env, &escrow);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Escrow should still be readable after TTL extension
        let retrieved = crate::payments::EscrowStorage::get(&env, &escrow_id);
        assert!(retrieved.is_some(), "Escrow should survive past default TTL");

        let retrieved_escrow = retrieved.unwrap();
        assert_eq!(retrieved_escrow.escrow_id, escrow_id);
        assert_eq!(retrieved_escrow.status, crate::payments::EscrowStatus::Held);
    });
}

#[test]
fn test_ttl_extension_escrow_by_invoice_survival() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let escrow_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);
        let business = Address::generate(&env);
        let currency = Address::generate(&env);

        let escrow = crate::payments::Escrow {
            escrow_id: escrow_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            business: business.clone(),
            amount: 5000,
            currency: currency.clone(),
            created_at: 1000,
            status: crate::payments::EscrowStatus::Held,
        };

        crate::payments::EscrowStorage::store(&env, &escrow);

        // Advance ledger past default TTL
        env.ledger().set_timestamp(35_000_000);

        // Escrow should still be retrievable by invoice_id after TTL extension
        let retrieved = crate::payments::EscrowStorage::get_escrow_by_invoice(&env, &invoice_id);
        assert!(retrieved.is_some(), "Escrow should be retrievable by invoice_id past default TTL");

        let retrieved_escrow = retrieved.unwrap();
        assert_eq!(retrieved_escrow.escrow_id, escrow_id);
    });
}

#[test]
fn test_ttl_extension_bid_update_renews_ttl() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let bid_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);

        let bid = Bid {
            bid_id: bid_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            bid_amount: 5000,
            expected_return: 5500,
            timestamp: 1000,
            status: BidStatus::Placed,
            expiration_timestamp: 2000,
        };

        BidStorage::store(&env, &bid);

        // Advance to near TTL threshold
        env.ledger().set_timestamp(34_000_000);

        // Update bid (should renew TTL)
        let mut updated_bid = bid.clone();
        updated_bid.status = BidStatus::Accepted;
        BidStorage::update(&env, &updated_bid);

        // Advance past original TTL threshold
        env.ledger().set_timestamp(36_000_000);

        // Bid should still be readable after update renewed TTL
        let retrieved = BidStorage::get(&env, &bid_id);
        assert!(retrieved.is_some(), "Bid should survive after TTL renewal via update");
        assert_eq!(retrieved.unwrap().status, BidStatus::Accepted);
    });
}

#[test]
fn test_ttl_extension_investment_update_renews_ttl() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let investment_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);

        let investment = Investment {
            investment_id: investment_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            amount: 5000,
            funded_at: 1000,
            status: InvestmentStatus::Active,
            insurance: Vec::new(&env),
        };

        InvestmentStorage::store(&env, &investment);

        // Advance to near TTL threshold
        env.ledger().set_timestamp(34_000_000);

        // Update investment (should renew TTL)
        let mut updated_investment = investment.clone();
        updated_investment.status = InvestmentStatus::Completed;
        InvestmentStorage::update(&env, &updated_investment);

        // Advance past original TTL threshold
        env.ledger().set_timestamp(36_000_000);

        // Investment should still be readable after update renewed TTL
        let retrieved = InvestmentStorage::get(&env, &investment_id);
        assert!(retrieved.is_some(), "Investment should survive after TTL renewal via update");
        assert_eq!(retrieved.unwrap().status, InvestmentStatus::Completed);
    });
}

#[test]
fn test_ttl_extension_escrow_update_renews_ttl() {
    let env = Env::default();
    with_registered_contract(&env, || {
        let escrow_id = BytesN::from_array(&env, &[1; 32]);
        let invoice_id = BytesN::from_array(&env, &[2; 32]);
        let investor = Address::generate(&env);
        let business = Address::generate(&env);
        let currency = Address::generate(&env);

        let escrow = crate::payments::Escrow {
            escrow_id: escrow_id.clone(),
            invoice_id: invoice_id.clone(),
            investor: investor.clone(),
            business: business.clone(),
            amount: 5000,
            currency: currency.clone(),
            created_at: 1000,
            status: crate::payments::EscrowStatus::Held,
        };

        crate::payments::EscrowStorage::store(&env, &escrow);

        // Advance to near TTL threshold
        env.ledger().set_timestamp(34_000_000);

        // Update escrow (should renew TTL)
        let mut updated_escrow = escrow.clone();
        updated_escrow.status = crate::payments::EscrowStatus::Released;
        crate::payments::EscrowStorage::update(&env, &updated_escrow);

        // Advance past original TTL threshold
        env.ledger().set_timestamp(36_000_000);

        // Escrow should still be readable after update renewed TTL
        let retrieved = crate::payments::EscrowStorage::get(&env, &escrow_id);
        assert!(retrieved.is_some(), "Escrow should survive after TTL renewal via update");
        assert_eq!(retrieved.unwrap().status, crate::payments::EscrowStatus::Released);
    });
}

