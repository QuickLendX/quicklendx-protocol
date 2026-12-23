#![cfg(test)]

use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, BytesN, Env, String, Vec};

use crate::invariants::{
    run_invariant_check_page, run_invariant_checks, InvariantId, MAX_INVARIANT_PAGE,
};
use crate::storage::{DataKey, InvariantIndex};
use crate::types::{
    Dispute, DisputeResolution, DisputeStatus, Invoice, InvoiceCategory, InvoiceStatus,
};
use crate::{QuickLendXContract, QuickLendXContractClient};

fn make_invoice(env: &Env, id: &BytesN<32>, business: &Address) -> Invoice {
    Invoice {
        id: id.clone(),
        business: business.clone(),
        amount: 10_000,
        currency: Address::generate(env),
        due_date: 0,
        status: InvoiceStatus::Pending,
        created_at: 0,
        description: String::from_str(env, "paged invariant test"),
        metadata_customer_name: None,
        metadata_customer_address: None,
        metadata_tax_id: None,
        metadata_notes: None,
        metadata_line_items: Vec::new(env),
        category: InvoiceCategory::Services,
        tags: Vec::new(env),
        funded_amount: 0,
        funded_at: None,
        investor: None,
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
            resolved_by: business.clone(),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(env),
        },
        total_paid: 0,
        payment_history: Vec::new(env),
        origination_fee_bps: None,
        late_payment_penalty_bps: None,
        early_payment_discount_bps: None,
    }
}

fn seed_invoices(env: &Env, contract_id: &Address, count: u32) -> Vec<BytesN<32>> {
    env.budget().reset_unlimited();
    env.as_contract(contract_id, || {
        InvariantIndex::set_ready(&env, true);
        let business = Address::generate(&env);
        let mut ids = Vec::new(&env);
        for index in 0..count {
            let mut raw = [0u8; 32];
            raw[..4].copy_from_slice(&index.to_be_bytes());
            let id = BytesN::from_array(&env, &raw);
            let invoice = make_invoice(&env, &id, &business);
            env.storage()
                .persistent()
                .set(&DataKey::Invoice(id.clone()), &invoice);
            InvariantIndex::add_invoice(&env, &id, InvoiceStatus::Pending);
            ids.push_back(id);
        }
        ids
    })
}

fn run_to_completion(env: &Env, contract_id: &Address, id: InvariantId) -> bool {
    let mut cursor = None;
    let mut passed = true;
    let mut max_instructions = 0u64;
    loop {
        env.budget().reset_default();
        let page = env.as_contract(contract_id, || {
            run_invariant_check_page(&env, id, cursor.clone(), MAX_INVARIANT_PAGE)
                .expect("invariant page should run")
        });
        max_instructions = max_instructions.max(env.budget().cpu_instruction_cost());
        passed &= page.passed_so_far;
        cursor = page.next_cursor;
        if cursor.is_none() {
            assert!(
                max_instructions < 20_000_000,
                "page exceeded fixed CPU ceiling: {max_instructions}"
            );
            return passed;
        }
    }
}

#[test]
fn large_invoice_book_passes_when_walked_in_pages() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    seed_invoices(&env, &contract_id, 1_005);

    let heartbeat = env.as_contract(&contract_id, || run_invariant_checks(&env));
    assert!(heartbeat.all_passed);
    let incomplete = String::from_str(
        &env,
        "incomplete: use paged checks; index backfill or scan bound requires continuation.",
    );
    assert!(heartbeat
        .checks
        .iter()
        .all(|check| check.evidence == incomplete));

    assert!(run_to_completion(
        &env,
        &contract_id,
        InvariantId::StorageIndexCoherence
    ));
}

#[test]
fn indexed_corruption_fails_on_its_page_and_stays_failed() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    let ids = seed_invoices(&env, &contract_id, MAX_INVARIANT_PAGE + 2);
    env.as_contract(&contract_id, || {
        InvariantIndex::change_invoice_status(
            &env,
            &ids.get(MAX_INVARIANT_PAGE + 1).unwrap(),
            InvoiceStatus::Pending,
            InvoiceStatus::Funded,
        );
    });

    let first_page = env.as_contract(&contract_id, || {
        run_invariant_check_page(
            &env,
            InvariantId::StorageIndexCoherence,
            None,
            MAX_INVARIANT_PAGE,
        )
        .unwrap()
    });
    assert!(first_page.passed_so_far);
    let second_page = env.as_contract(&contract_id, || {
        run_invariant_check_page(
            &env,
            InvariantId::StorageIndexCoherence,
            first_page.next_cursor,
            MAX_INVARIANT_PAGE,
        )
        .unwrap()
    });
    assert!(!second_page.passed_so_far);
}

#[test]
fn status_index_positions_survive_status_changes() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    let ids = seed_invoices(&env, &contract_id, 3);
    env.as_contract(&contract_id, || {
        for (id, status) in [
            (ids.get(0).unwrap(), InvoiceStatus::Funded),
            (ids.get(1).unwrap(), InvoiceStatus::Paid),
        ] {
            InvariantIndex::change_invoice_status(&env, &id, InvoiceStatus::Pending, status);
            let key = DataKey::Invoice(id.clone());
            let mut invoice: Invoice = env.storage().persistent().get(&key).unwrap();
            invoice.status = status;
            env.storage().persistent().set(&key, &invoice);
        }
    });

    assert!(run_to_completion(
        &env,
        &contract_id,
        InvariantId::StorageIndexCoherence
    ));
}

#[test]
fn invariant_page_entrypoint_requires_admin_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.initialize_admin(&admin);

    let page = client.invariant_check_page(
        &admin,
        &InvariantId::StorageIndexCoherence,
        &None,
        &MAX_INVARIANT_PAGE,
    );
    assert!(page.passed_so_far);

    let stranger = Address::generate(&env);
    assert!(client
        .try_invariant_check_page(
            &stranger,
            &InvariantId::StorageIndexCoherence,
            &None,
            &MAX_INVARIANT_PAGE,
        )
        .is_err());
}

#[test]
fn legacy_indexes_can_be_backfilled_in_bounded_batches() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.initialize_admin(&admin);

    let id = BytesN::from_array(&env, &[9u8; 32]);
    env.as_contract(&contract_id, || {
        InvariantIndex::set_ready(&env, false);
        let business = Address::generate(&env);
        let invoice = make_invoice(&env, &id, &business);
        env.storage()
            .persistent()
            .set(&DataKey::Invoice(id.clone()), &invoice);
    });

    let mut invoice_ids = Vec::new(&env);
    invoice_ids.push_back(id);
    client.backfill_invariant_indexes(
        &admin,
        &invoice_ids,
        &Vec::new(&env),
        &Vec::new(&env),
        &1,
        &0,
        &0,
        &true,
    );

    let page = client.invariant_check_page(
        &admin,
        &InvariantId::StorageIndexCoherence,
        &None,
        &MAX_INVARIANT_PAGE,
    );
    assert!(page.passed_so_far);
    assert!(page.next_cursor.is_none());
}
