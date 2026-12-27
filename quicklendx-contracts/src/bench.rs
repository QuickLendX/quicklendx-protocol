//! Bench helpers for gas and CPU instruction measurement.
//!
//! This module is compiled under `#[cfg(any(test, feature = "testutils"))]`
//! and provides [`measure`], [`measure_unlimited`], and [`instructions_used`]
//! backed by `env.cost_estimate().budget()` so closures without a contract
//! invocation do not panic.
//!
//! In `soroban-sdk` 25, `env.cost_estimate().resources()` only reports the
//! last top-level invocation and panics if none has occurred. These helpers
//! therefore:
//! - reset the budget before running the closure (`reset_default`, or
//!   `reset_unlimited` via [`measure_unlimited`]) and read CPU instructions
//!   from `budget().cpu_instruction_cost()`;
//! - read `read_bytes` and `write_bytes` from the last top-level invocation
//!   via `env.host().get_last_invocation_resources()`, returning `0` when no
//!   invocation has occurred (I/O bytes are always last-invocation numbers);
//! - note that `soroban-sdk` 25 unconditionally enables invocation metering,
//!   which resets the host budget before each new top-level contract call;
//!   multiple calls executed inside a single `env.as_contract` frame (or
//!   direct host calls without contract invocations) accumulate as expected.

use alloc::string::{String, ToString};
use soroban_sdk::Env;

/// Budget deltas recorded for a scenario.
///
/// `instructions` is read from `env.cost_estimate().budget().cpu_instruction_cost()`.
/// `read_bytes` and `write_bytes` are last-invocation numbers reported by the
/// host (or `0` when no top-level contract invocation has occurred on `env`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BudgetDelta {
    /// Scenario label supplied to [`measure`] or [`measure_unlimited`].
    pub label: String,
    /// CPU instructions consumed according to the environment budget tracker.
    pub instructions: u64,
    /// Disk bytes read during the last top-level invocation (`0` if none).
    pub read_bytes: u64,
    /// Bytes written during the last top-level invocation (`0` if none).
    pub write_bytes: u64,
}

fn measure_with_reset<F: FnOnce()>(env: &Env, label: &str, unlimited: bool, f: F) -> BudgetDelta {
    let mut budget = env.cost_estimate().budget();
    if unlimited {
        budget.reset_unlimited();
    } else {
        budget.reset_default();
    }

    f();

    let instructions = budget.cpu_instruction_cost();
    let (read_bytes, write_bytes) = env
        .host()
        .get_last_invocation_resources()
        .map(|resources| {
            (
                resources.disk_read_bytes as u64,
                resources.write_bytes as u64,
            )
        })
        .unwrap_or((0, 0));

    BudgetDelta {
        label: label.to_string(),
        instructions,
        read_bytes,
        write_bytes,
    }
}

/// Measure the budget delta for a closure using the default Soroban budget.
///
/// Resets the environment budget with `reset_default()` before running `f`,
/// reads `cpu_instruction_cost()` afterward, and populates `read_bytes` and
/// `write_bytes` from the last top-level invocation's metered resources (`0`
/// if no invocation has occurred on `env`).
pub fn measure<F: FnOnce()>(env: &Env, label: &str, f: F) -> BudgetDelta {
    measure_with_reset(env, label, false, f)
}

/// Measure the budget delta for a closure using an unlimited Soroban budget.
///
/// Behaves like [`measure`], but calls `reset_unlimited()` before running `f`
/// so large setup or batch closures do not hit default budget limits.
/// `read_bytes` and `write_bytes` are still last-invocation numbers (`0` if
/// no invocation has occurred on `env`).
pub fn measure_unlimited<F: FnOnce()>(env: &Env, label: &str, f: F) -> BudgetDelta {
    measure_with_reset(env, label, true, f)
}

/// Helper to retrieve only the number of CPU instructions consumed according
/// to the environment's budget tracker.
///
/// Unlike `env.cost_estimate().resources().instructions`, this never panics
/// when no contract invocation has occurred yet.
pub fn instructions_used(env: &Env) -> u64 {
    env.cost_estimate().budget().cpu_instruction_cost()
}

/// Nested re-export so both `bench::*` and `bench::bench::*` import paths resolve.
pub mod bench {
    pub use super::{instructions_used, measure, measure_unlimited, BudgetDelta};
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::init::ProtocolInitializer;
    use crate::{QuickLendXContract, QuickLendXContractClient};

    #[test]
    fn measure_returns_nonzero_instructions_for_noop_contract_call() {
        let env = Env::default();
        let contract_id = env.register(QuickLendXContract, ());
        let client = QuickLendXContractClient::new(&env, &contract_id);

        let delta = measure(&env, "get_version", || {
            let _ = client.get_version();
        });

        assert_eq!(delta.label, "get_version");
        assert!(
            delta.instructions > 0,
            "expected nonzero instructions for contract call, got {}",
            delta.instructions
        );
    }

    #[test]
    fn measure_two_calls_in_one_closure_cost_more_than_one() {
        let env = Env::default();
        let contract_id = env.register(QuickLendXContract, ());

        let one = measure(&env, "one_call", || {
            env.as_contract(&contract_id, || {
                let _ = ProtocolInitializer::get_version(&env);
            });
        });
        let two = measure(&env, "two_calls", || {
            env.as_contract(&contract_id, || {
                let _ = ProtocolInitializer::get_version(&env);
                let _ = ProtocolInitializer::get_version(&env);
            });
        });

        assert!(
            two.instructions > one.instructions,
            "expected two calls ({}) to cost more than one call ({})",
            two.instructions,
            one.instructions
        );
    }

    #[test]
    fn measure_without_contract_call_does_not_panic() {
        let env = Env::default();

        let delta = measure(&env, "no_invocation", || {
            let _ = soroban_sdk::String::from_str(&env, "hello");
        });

        assert_eq!(delta.label, "no_invocation");
        assert_eq!(delta.read_bytes, 0);
        assert_eq!(delta.write_bytes, 0);
        assert_eq!(instructions_used(&env), delta.instructions);
    }

    #[test]
    fn measure_round_trips_label_and_unlimited_mode() {
        let env = Env::default();
        let scenario = String::from("unlimited_scenario");

        let delta = measure_unlimited(&env, &scenario, || {
            let _ = soroban_sdk::String::from_str(&env, "payload");
        });

        assert_eq!(delta.label, scenario);
        assert_eq!(delta.read_bytes, 0);
        assert_eq!(delta.write_bytes, 0);
    }

    #[test]
    fn nested_bench_reexport_resolves() {
        let env = Env::default();
        let delta: bench::BudgetDelta = bench::measure(&env, "nested", || {});
        assert_eq!(delta.label, "nested");
        assert_eq!(bench::instructions_used(&env), delta.instructions);

        let unlimited_delta = bench::measure_unlimited(&env, "nested_unlimited", || {});
        assert_eq!(unlimited_delta.label, "nested_unlimited");
    }
}
