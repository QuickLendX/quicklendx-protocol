//! Tests for `QuickLendXContract::search_invoices_paged`:
//! - Cursor paging visits every match once across single and multiple statuses
//! - Stale cursors are rejected with `UnstableCursor` after concurrent status changes
//! - Scan budget (`SEARCH_SCAN_BUDGET`) is enforced even when no invoices match
//! - Within-page ranking (`ExactId` > `PartialMatch`, then `created_at` desc)
//! - Exact customer-name fast path via the customer secondary index
//! - Invalid query rejection
//! - Per-call CPU and memory budget bounds with hundreds of stored invoices

use crate::errors::QuickLendXError;
use crate::invoice_search::SEARCH_SCAN_BUDGET;
use crate::storage::InvoiceStorage;
use crate::types::{Invoice, InvoiceCategory, InvoiceStatus, SearchRank};
use crate::{QuickLendXContract, QuickLendXContractClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, String, Vec,
};

const BASE_TIMESTAMP: u64 = 1_700_000_000;

fn setup_contract() -> (Env, Address, QuickLendXContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(BASE_TIMESTAMP);
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    (env, contract_id, client)
}

fn store_invoice(
    env: &Env,
    contract_id: &Address,
    business: &Address,
    currency: &Address,
    status: InvoiceStatus,
    created_at: u64,
    description: &str,
    customer_name: Option<&str>,
) -> BytesN<32> {
    env.as_contract(contract_id, || {
        let mut invoice = Invoice::new(
            env,
            business.clone(),
            10_000,
            currency.clone(),
            BASE_TIMESTAMP + 86_400,
            String::from_str(env, description),
            InvoiceCategory::Services,
            Vec::new(env),
            None,
            None,
            None,
        )
        .unwrap();
        invoice.status = status;
        invoice.created_at = created_at;
        invoice.metadata_customer_name = customer_name.map(|name| String::from_str(env, name));
        let id = invoice.id.clone();
        InvoiceStorage::store(env, &invoice);
        id
    })
}

fn bytes_to_hex(env: &Env, bytes: &BytesN<32>) -> String {
    let mut hex = alloc::string::String::with_capacity(64);
    for b in bytes.to_array() {
        let hi = b >> 4;
        let lo = b & 0x0f;
        hex.push(if hi < 10 {
            (b'0' + hi) as char
        } else {
            (b'a' + hi - 10) as char
        });
        hex.push(if lo < 10 {
            (b'0' + lo) as char
        } else {
            (b'a' + lo - 10) as char
        });
    }
    String::from_str(env, &hex)
}

#[test]
fn test_paging_visits_every_match_once_status_scoped_and_all() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    let mut expected_pending = Vec::new(&env);
    let mut expected_all = Vec::new(&env);

    for i in 0..7u64 {
        let id = store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Pending,
            BASE_TIMESTAMP + i,
            "alpha consulting services",
            None,
        );
        expected_pending.push_back(id.clone());
        expected_all.push_back(id);
    }

    // Non-matching invoice in Pending
    store_invoice(
        &env,
        &contract_id,
        &business,
        &currency,
        InvoiceStatus::Pending,
        BASE_TIMESTAMP + 100,
        "unrelated hardware order",
        None,
    );

    for i in 0..4u64 {
        let id = store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Verified,
            BASE_TIMESTAMP + 200 + i,
            "alpha cloud hosting",
            None,
        );
        expected_all.push_back(id);
    }

    // Status-scoped paging (Pending only, limit 3)
    let mut seen_pending = Vec::new(&env);
    let mut cursor: Option<String> = None;
    loop {
        let page = client.search_invoices_paged(
            &String::from_str(&env, "alpha"),
            &Some(InvoiceStatus::Pending),
            &cursor,
            &3,
        );
        for item in page.items.iter() {
            assert!(!seen_pending.contains(&item.invoice_id), "duplicate match");
            seen_pending.push_back(item.invoice_id);
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(seen_pending.len(), expected_pending.len());
    for id in expected_pending.iter() {
        assert!(seen_pending.contains(&id));
    }

    // Cross-status paging (status = None, limit 3)
    let mut seen_all = Vec::new(&env);
    let mut cursor: Option<String> = None;
    loop {
        let page = client.search_invoices_paged(
            &String::from_str(&env, "alpha"),
            &None,
            &cursor,
            &3,
        );
        for item in page.items.iter() {
            assert!(!seen_all.contains(&item.invoice_id), "duplicate match");
            seen_all.push_back(item.invoice_id);
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(seen_all.len(), expected_all.len());
    for id in expected_all.iter() {
        assert!(seen_all.contains(&id));
    }
}

#[test]
fn test_cursor_rejected_after_concurrent_status_change() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    let mut first_id = None;
    for i in 0..5u64 {
        let id = store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Pending,
            BASE_TIMESTAMP + i,
            "beta logistics",
            None,
        );
        if first_id.is_none() {
            first_id = Some(id);
        }
    }

    let page1 = client.search_invoices_paged(
        &String::from_str(&env, "beta"),
        &Some(InvoiceStatus::Pending),
        &None,
        &2,
    );
    assert_eq!(page1.items.len(), 2);
    assert!(page1.next_cursor.is_some());

    // Mutate status index (Pending -> Verified)
    env.as_contract(&contract_id, || {
        let mut inv = InvoiceStorage::get_invoice(&env, first_id.as_ref().unwrap()).unwrap();
        inv.status = InvoiceStatus::Verified;
        InvoiceStorage::update(&env, &inv);
    });

    let err = client.try_search_invoices_paged(
        &String::from_str(&env, "beta"),
        &Some(InvoiceStatus::Pending),
        &page1.next_cursor,
        &2,
    );
    assert_eq!(err, Err(Ok(QuickLendXError::UnstableCursor)));

    // Malformed cursor returns InvalidCursor
    let bad = client.try_search_invoices_paged(
        &String::from_str(&env, "beta"),
        &Some(InvoiceStatus::Pending),
        &Some(String::from_str(&env, "not-a-valid-cursor")),
        &2,
    );
    assert_eq!(bad, Err(Ok(QuickLendXError::InvalidCursor)));
}

#[test]
fn test_scan_budget_respected_with_no_matches() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    let total_invoices = SEARCH_SCAN_BUDGET * 2 + 5;
    for i in 0..total_invoices {
        store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Pending,
            BASE_TIMESTAMP + i as u64,
            "standard supply invoice",
            None,
        );
    }

    let mut total_scanned = 0u32;
    let mut pages = 0u32;
    let mut cursor: Option<String> = None;

    loop {
        let page = client.search_invoices_paged(
            &String::from_str(&env, "nonexistentquery"),
            &Some(InvoiceStatus::Pending),
            &cursor,
            &10,
        );
        assert!(page.items.is_empty());
        assert!(page.scanned <= SEARCH_SCAN_BUDGET);
        total_scanned += page.scanned;
        pages += 1;
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
    }

    assert_eq!(total_scanned, total_invoices);
    assert_eq!(pages, 3);
}

#[test]
fn test_within_page_ranking_order() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    let older_id = store_invoice(
        &env,
        &contract_id,
        &business,
        &currency,
        InvoiceStatus::Pending,
        BASE_TIMESTAMP + 10,
        "gamma invoice older",
        None,
    );
    let newer_id = store_invoice(
        &env,
        &contract_id,
        &business,
        &currency,
        InvoiceStatus::Pending,
        BASE_TIMESTAMP + 50,
        "gamma invoice newer",
        None,
    );

    let page = client.search_invoices_paged(
        &String::from_str(&env, "gamma"),
        &Some(InvoiceStatus::Pending),
        &None,
        &10,
    );
    assert_eq!(page.items.len(), 2);
    assert_eq!(page.items.get(0).unwrap().invoice_id, newer_id);
    assert_eq!(page.items.get(0).unwrap().rank, SearchRank::PartialMatch);
    assert_eq!(page.items.get(1).unwrap().invoice_id, older_id);

    // Exact ID match ranks as ExactId
    let hex_query = bytes_to_hex(&env, &older_id);
    let exact_page = client.search_invoices_paged(
        &hex_query,
        &Some(InvoiceStatus::Pending),
        &None,
        &10,
    );
    assert_eq!(exact_page.items.len(), 1);
    assert_eq!(exact_page.items.get(0).unwrap().invoice_id, older_id);
    assert_eq!(exact_page.items.get(0).unwrap().rank, SearchRank::ExactId);
}

#[test]
fn test_exact_customer_name_fast_path() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    // Store many unrelated invoices first so a full status scan would take multiple pages.
    for i in 0..(SEARCH_SCAN_BUDGET * 2) {
        store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Pending,
            BASE_TIMESTAMP + i as u64,
            "unrelated filler invoice",
            Some("Other Customer"),
        );
    }

    let target_pending = store_invoice(
        &env,
        &contract_id,
        &business,
        &currency,
        InvoiceStatus::Pending,
        BASE_TIMESTAMP + 500,
        "retainer",
        Some("Acme Corp"),
    );
    let target_verified = store_invoice(
        &env,
        &contract_id,
        &business,
        &currency,
        InvoiceStatus::Verified,
        BASE_TIMESTAMP + 600,
        "retainer",
        Some("Acme Corp"),
    );

    // Exact customer name hits the customer index directly in 1 call (scanned == 2, not 66).
    let page = client.search_invoices_paged(
        &String::from_str(&env, "Acme Corp"),
        &None,
        &None,
        &10,
    );
    assert_eq!(page.scanned, 2);
    assert_eq!(page.items.len(), 2);
    assert_eq!(page.items.get(0).unwrap().invoice_id, target_verified);
    assert_eq!(page.items.get(1).unwrap().invoice_id, target_pending);
    assert!(page.next_cursor.is_none());

    // Respects status filter on the fast path too.
    let pending_only = client.search_invoices_paged(
        &String::from_str(&env, "Acme Corp"),
        &Some(InvoiceStatus::Pending),
        &None,
        &10,
    );
    assert_eq!(pending_only.items.len(), 1);
    assert_eq!(pending_only.items.get(0).unwrap().invoice_id, target_pending);
}

#[test]
fn test_invalid_queries_return_error() {
    let (env, _contract_id, client) = setup_contract();

    for bad in ["", "   ", "!!!---", &"a".repeat(101)] {
        let res = client.try_search_invoices_paged(
            &String::from_str(&env, bad),
            &None,
            &None,
            &10,
        );
        assert_eq!(res, Err(Ok(QuickLendXError::InvalidDescription)));
    }
}

#[test]
fn test_search_invoices_paged_budget_bounded_with_many_invoices() {
    let (env, contract_id, client) = setup_contract();
    let business = Address::generate(&env);
    let currency = Address::generate(&env);

    // Store 250 invoices across Pending so total dataset far exceeds SEARCH_SCAN_BUDGET.
    env.budget().reset_unlimited();
    for i in 0..250u64 {
        store_invoice(
            &env,
            &contract_id,
            &business,
            &currency,
            InvoiceStatus::Pending,
            BASE_TIMESTAMP + i,
            "quarterly supply chain invoice",
            None,
        );
    }

    // Measure a single paged search call with no matches (worst-case full scan budget).
    env.budget().reset_default();
    let page = client.search_invoices_paged(
        &String::from_str(&env, "zzzznomatch"),
        &Some(InvoiceStatus::Pending),
        &None,
        &10,
    );
    let resources = env.cost_estimate().resources();
    let cpu = (resources.instructions as u64).max(env.budget().cpu_instruction_cost());
    let mem = (resources.mem_bytes as u64).max(env.budget().memory_bytes_cost());

    assert_eq!(page.scanned, SEARCH_SCAN_BUDGET);
    assert!(page.next_cursor.is_some());

    // Stay strictly under Soroban's per-transaction CPU (100M) and memory (40 MiB) caps.
    const MAX_PAGE_CPU_INSTRUCTIONS: u64 = 50_000_000;
    const MAX_PAGE_MEM_BYTES: u64 = 20_000_000;

    assert!(
        cpu <= MAX_PAGE_CPU_INSTRUCTIONS,
        "search_invoices_paged CPU {} exceeded bound {}",
        cpu,
        MAX_PAGE_CPU_INSTRUCTIONS
    );
    assert!(
        mem <= MAX_PAGE_MEM_BYTES,
        "search_invoices_paged memory {} exceeded bound {}",
        mem,
        MAX_PAGE_MEM_BYTES
    );
}
