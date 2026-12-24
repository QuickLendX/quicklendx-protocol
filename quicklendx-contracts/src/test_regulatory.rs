//! The production policy remains a no-op; the deny seam is test-only.
use crate::{regulatory::require_regulatory_ok, QuickLendXContract};
use soroban_sdk::{testutils::Address as _, Address, Env};

#[test]
fn test_require_regulatory_ok_is_noop() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    env.as_contract(&contract_id, || {
        for _ in 0..20 {
            let actor = Address::generate(&env);
            assert!(require_regulatory_ok(&env, &actor).is_ok());
        }
    });
}

#[test]
fn returns_ok_without_requiring_authorization() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    // Deliberately do not mock authorization: the policy itself requires none.
    env.as_contract(&contract_id, || {
        require_regulatory_ok(&env, &Address::generate(&env)).unwrap();
    });
}

#[test]
fn is_idempotent_across_repeated_calls() {
    let env = Env::default();
    let contract_id = env.register(QuickLendXContract, ());
    let actor = Address::generate(&env);
    env.as_contract(&contract_id, || {
        for _ in 0..10 {
            assert!(require_regulatory_ok(&env, &actor).is_ok());
        }
    });
}
