//! Integration tests for the `get_freshness` contract endpoint.
//!
//! Verifies that the contract-level freshness query returns a
//! `FreshnessMetadata` struct with the expected ledger sequence, lag,
//! ISO-8601 timestamp, and cursor format (`"{seq}_{offset}"`).
//!
//! These tests run on every CI matrix entry (no feature gate).

use super::*;
use soroban_sdk::{testutils::Ledger, Env, String};

fn setup() -> (Env, QuickLendXContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(QuickLendXContract, ());
    let client = QuickLendXContractClient::new(&env, &contract_id);
    (env, client)
}

#[test]
fn test_get_freshness_returns_all_fields() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(500);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&500u32, &1_700_000_000u64, &0u32);

    assert_eq!(result.last_indexed_ledger, 500);
    assert_eq!(result.index_lag_seconds, 0);
    assert_eq!(
        result.last_updated_at,
        String::from_str(&env, "2023-11-14T22:13:20Z")
    );
    assert_eq!(result.cursor, String::from_str(&env, "500_0"));
}

#[test]
fn test_get_freshness_zero_lag() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(500);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&500u32, &1_700_000_000u64, &0u32);

    assert_eq!(result.index_lag_seconds, 0);
}

#[test]
fn test_get_freshness_positive_lag() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(500);
    env.ledger().set_timestamp(1_700_000_060); // 60 s ahead of indexed

    let result = client.get_freshness(&499u32, &1_700_000_000u64, &0u32);

    assert_eq!(result.last_indexed_ledger, 499);
    assert_eq!(result.index_lag_seconds, 60);
}

#[test]
fn test_get_freshness_negative_lag_for_future_timestamp() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(500);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&500u32, &1_700_000_005u64, &0u32);

    assert_eq!(result.index_lag_seconds, -5);
}

#[test]
fn test_get_freshness_cursor_encodes_seq_and_offset() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(1000);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&1000u32, &1_700_000_000u64, &25u32);

    assert_eq!(result.cursor, String::from_str(&env, "1000_25"));
}

#[test]
fn test_get_freshness_last_updated_at_is_iso8601() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(1000);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&1000u32, &1_700_000_000u64, &0u32);

    // Must be exactly 20 chars: "YYYY-MM-DDTHH:MM:SSZ"
    assert_eq!(result.last_updated_at.len(), 20);
    assert_eq!(
        result.last_updated_at,
        String::from_str(&env, "2023-11-14T22:13:20Z")
    );
}

#[test]
fn get_freshness_ledger_seq_boundaries() {
    let (env, client) = setup();
    env.ledger().set_timestamp(1_700_000_000);

    for seq in [0u32, 1u32, u32::MAX - 1, u32::MAX] {
        env.ledger().set_sequence_number(seq);
        let result = client.get_freshness(&seq, &1_700_000_000u64, &0u32);
        assert_eq!(result.last_indexed_ledger, seq);
    }
}

#[test]
fn test_get_freshness_no_topology_in_cursor() {
    let (env, client) = setup();
    env.ledger().set_sequence_number(1000);
    env.ledger().set_timestamp(1_700_000_000);

    let result = client.get_freshness(&1000u32, &1_700_000_000u64, &0u32);

    // Cursor must only contain digits and underscore.
    let cursor = result.cursor;
    let cursor_len = cursor.len() as usize;
    let mut buf = [0u8; 22];
    cursor.copy_into_slice(&mut buf[..cursor_len]);
    for b in &buf[..cursor_len] {
        assert!(b.is_ascii_digit() || *b == b'_');
    }
}
