//! # Freshness lag calculation tests (Issue #1541)
//!
//! Locks in the three core lag scenarios for `get_freshness`:
//!
//! 1. **Lag at zero** — indexed timestamp matches current ledger time; lag = 0.
//! 2. **Lag at positive** — current ledger time is ahead of indexed timestamp;
//!    lag = current - indexed (positive seconds).
//! 3. **Lag during pause** — contract is paused but `get_freshness` remains
//!    callable (it is a read-only diagnostic endpoint) and still returns the
//!    correct lag for the time elapsed since indexing.
//!
//! These tests use plain `#[cfg(test)]` — no feature gate — so they run on
//! every CI matrix entry.

#[cfg(test)]
mod test_freshness_lag {
    use crate::freshness::DEFAULT_MAX_FRESHNESS_DRIFT_SECS;
    use crate::{QuickLendXContract, QuickLendXContractClient};
    use soroban_sdk::{
        testutils::{Address as _, Ledger},
        Address, Env,
    };

    fn setup() -> (Env, QuickLendXContractClient<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(QuickLendXContract, ());
        let client = QuickLendXContractClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        client.initialize_admin(&admin);
        (env, client, admin)
    }

    #[test]
    fn lag_is_zero_when_indexed_timestamp_matches_current_ledger_time() {
        let (env, client, _) = setup();
        let now = 1_700_000_000u64;
        env.ledger().set_timestamp(now);

        let result = client.get_freshness(&500u32, &now, &0u32);
        assert_eq!(
            result.index_lag_seconds, 0,
            "lag must be exactly 0 when indexed == current"
        );
    }

    #[test]
    fn lag_zero_is_not_stale() {
        let (env, client, _) = setup();
        let now = 1_700_000_000u64;
        env.ledger().set_timestamp(now);

        let result = client.get_freshness(&500u32, &now, &0u32);
        assert!(
            result.index_lag_seconds <= DEFAULT_MAX_FRESHNESS_DRIFT_SECS,
            "zero lag must be within the freshness drift bound"
        );
    }

    #[test]
    fn lag_is_zero_at_unix_epoch_when_indexed_equals_current() {
        let (env, client, _) = setup();
        env.ledger().set_timestamp(0);
        env.ledger().set_sequence_number(1);

        let result = client.get_freshness(&1u32, &0u64, &0u32);
        assert_eq!(
            result.index_lag_seconds, 0,
            "lag must be 0 at epoch boundary when timestamps match"
        );
    }

    #[test]
    fn lag_equals_elapsed_seconds_when_current_is_ahead_of_indexed() {
        let (env, client, _) = setup();
        let indexed = 1_700_000_000u64;
        let elapsed = 60u64;
        env.ledger().set_timestamp(indexed + elapsed);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(
            result.index_lag_seconds, elapsed as i64,
            "lag must equal elapsed seconds"
        );
    }

    #[test]
    fn lag_of_one_second_is_positive_and_fresh() {
        let (env, client, _) = setup();
        let indexed = 1_700_000_000u64;
        env.ledger().set_timestamp(indexed + 1);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(result.index_lag_seconds, 1);
        assert!(
            result.index_lag_seconds <= DEFAULT_MAX_FRESHNESS_DRIFT_SECS,
            "1 s lag is well within the drift bound"
        );
    }

    #[test]
    fn lag_exactly_at_drift_bound_is_accepted_as_fresh() {
        let (env, client, _) = setup();
        let bound = DEFAULT_MAX_FRESHNESS_DRIFT_SECS as u64;
        let indexed = 1_700_000_000u64;
        env.ledger().set_timestamp(indexed + bound);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(result.index_lag_seconds, DEFAULT_MAX_FRESHNESS_DRIFT_SECS);
        assert!(
            result.index_lag_seconds <= DEFAULT_MAX_FRESHNESS_DRIFT_SECS,
            "lag at the bound is not yet stale"
        );
    }

    #[test]
    fn lag_one_second_past_drift_bound_is_stale() {
        let (env, client, _) = setup();
        let bound = DEFAULT_MAX_FRESHNESS_DRIFT_SECS as u64;
        let indexed = 1_700_000_000u64;
        env.ledger().set_timestamp(indexed + bound + 1);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(
            result.index_lag_seconds,
            DEFAULT_MAX_FRESHNESS_DRIFT_SECS + 1
        );
        assert!(
            result.index_lag_seconds > DEFAULT_MAX_FRESHNESS_DRIFT_SECS,
            "lag one second past the bound must be considered stale"
        );
    }

    #[test]
    fn lag_grows_monotonically_with_elapsed_time() {
        let (env, client, _) = setup();
        let indexed = 1_700_000_000u64;
        let steps = [0u64, 1, 30, 60, 120, 121, 300, 600];
        let mut previous = i64::MIN;

        for &elapsed in &steps {
            env.ledger().set_timestamp(indexed + elapsed);
            let result = client.get_freshness(&500u32, &indexed, &0u32);
            let lag = result.index_lag_seconds;

            assert!(
                lag >= previous,
                "lag {lag} at elapsed {elapsed}s must not be less than previous lag {previous}"
            );
            assert_eq!(
                lag, elapsed as i64,
                "lag must equal elapsed seconds ({elapsed}s)"
            );
            previous = lag;
        }
    }

    #[test]
    fn lag_is_negative_when_indexed_timestamp_is_in_the_future() {
        let (env, client, _) = setup();
        let now = 1_700_000_000u64;
        let skew = 5u64;
        env.ledger().set_timestamp(now);

        let result = client.get_freshness(&500u32, &(now + skew), &0u32);
        assert_eq!(
            result.index_lag_seconds,
            -(skew as i64),
            "future indexed timestamp gives negative lag"
        );
        assert!(
            result.index_lag_seconds <= DEFAULT_MAX_FRESHNESS_DRIFT_SECS,
            "negative lag (clock skew) must not be treated as stale"
        );
    }

    #[test]
    fn lag_is_correct_when_contract_is_paused() {
        let (env, client, admin) = setup();
        let indexed = 1_700_000_000u64;
        let elapsed = 45u64;
        env.ledger().set_timestamp(indexed + elapsed);

        client.pause(&admin);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(
            result.index_lag_seconds, elapsed as i64,
            "lag must equal elapsed seconds even while contract is paused"
        );
    }

    #[test]
    fn lag_is_zero_when_paused_and_timestamps_match() {
        let (env, client, admin) = setup();
        let now = 1_700_000_000u64;
        env.ledger().set_timestamp(now);

        client.pause(&admin);

        let result = client.get_freshness(&500u32, &now, &0u32);
        assert_eq!(
            result.index_lag_seconds, 0,
            "zero lag must be reported correctly while paused"
        );
    }

    #[test]
    fn lag_accumulates_correctly_during_pause() {
        let (env, client, admin) = setup();
        let indexed = 1_700_000_000u64;

        env.ledger().set_timestamp(indexed + 10);
        client.pause(&admin);

        let elapsed_while_paused = 90u64;
        env.ledger()
            .set_timestamp(indexed + 10 + elapsed_while_paused);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(
            result.index_lag_seconds,
            (10 + elapsed_while_paused) as i64,
            "lag must reflect total elapsed time since indexing, not just time since pause"
        );
    }

    #[test]
    fn lag_is_correct_after_unpause() {
        let (env, client, admin) = setup();
        let indexed = 1_700_000_000u64;

        env.ledger().set_timestamp(indexed + 30);
        client.pause(&admin);

        env.ledger().set_timestamp(indexed + 90);
        client.unpause(&admin);

        let result = client.get_freshness(&500u32, &indexed, &0u32);
        assert_eq!(
            result.index_lag_seconds, 90,
            "lag must equal total elapsed time after unpause"
        );
    }
}
