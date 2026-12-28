//! Unit tests for `FeeManager::validate_cross_fee_consistency`.
#![cfg(test)]

use crate::admin::AdminStorage;
use crate::errors::QuickLendXError;
use crate::fees::{FeeManager, FeeType};
use crate::QuickLendXContract;
use soroban_sdk::{testutils::Address as _, Address, Env};

fn setup(env: &Env) -> (Address, Address) {
    let contract_id = env.register(QuickLendXContract, ());
    let admin = Address::generate(env);

    env.mock_all_auths();
    env.as_contract(&contract_id, || AdminStorage::initialize(env, &admin))
        .expect("admin init");
    env.as_contract(&contract_id, || FeeManager::initialize(env, &admin))
        .expect("fee init");

    (contract_id, admin)
}

#[test]
fn cross_fee_inactive_update_excluded_from_min_fee_budget() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);

    env.as_contract(&contract_id, || {
        // Default active mins: Platform (100) + Processing (50) + Verification (100) = 250.
        // MAX_TOTAL_MIN_FEES = 2_500_000_000_000.
        // Push active total to the exact cap via Platform.
        FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::Platform,
            0,
            2_499_999_999_850,
            2_499_999_999_850,
            true,
        )
        .expect("exact cap should succeed");

        // Adding another active fee structure pushes total over MAX_TOTAL_MIN_FEES.
        let err = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::EarlyPayment,
            0,
            1,
            1_000,
            true,
        )
        .unwrap_err();
        assert_eq!(err, QuickLendXError::InvalidFeeConfiguration);

        // Configuring an inactive fee structure must not count toward the active minimum budget.
        let inactive = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::EarlyPayment,
            0,
            1_000_000_000_000,
            1_000_000_000_000,
            false,
        )
        .expect("inactive fee structure should not count toward active min_fee budget");
        assert!(!inactive.is_active);
        assert_eq!(inactive.min_fee, 1_000_000_000_000);

        // Deactivating an existing active fee structure with a large min_fee also succeeds
        // because its min_fee is excluded when is_active == false.
        let deactivated = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::Processing,
            0,
            2_500_000_000_000,
            2_500_000_000_000,
            false,
        )
        .expect("deactivating Processing should not exceed active min_fee budget");
        assert!(!deactivated.is_active);
    });
}

#[test]
fn cross_fee_late_payment_max_below_platform_max_rejected() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);

    env.as_contract(&contract_id, || {
        // Default Platform has min_fee = 100, max_fee = 1_000_000.
        let err = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            100,
            999_999,
            true,
        )
        .unwrap_err();
        assert_eq!(err, QuickLendXError::InvalidFeeConfiguration);

        // Equal to Platform max_fee is allowed.
        let equal = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            100,
            1_000_000,
            true,
        )
        .expect("LatePayment max_fee equal to Platform max_fee should succeed");
        assert_eq!(equal.max_fee, 1_000_000);

        // Greater than Platform max_fee is allowed.
        let higher = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            100,
            2_000_000,
            true,
        )
        .expect("LatePayment max_fee above Platform max_fee should succeed");
        assert_eq!(higher.max_fee, 2_000_000);
    });
}

#[test]
fn cross_fee_platform_max_above_late_payment_max_rejected() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);

    env.as_contract(&contract_id, || {
        // Configure LatePayment with max_fee = 1_500_000 (>= default Platform max_fee 1_000_000).
        FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            100,
            1_500_000,
            true,
        )
        .expect("initial LatePayment setup should succeed");

        // Raising Platform max_fee above LatePayment max_fee must fail.
        let err = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::Platform,
            200,
            100,
            1_500_001,
            true,
        )
        .unwrap_err();
        assert_eq!(err, QuickLendXError::InvalidFeeConfiguration);

        // Existing Platform max_fee must remain unchanged.
        let stored = FeeManager::get_fee_structure(&env, &FeeType::Platform)
            .expect("Platform fee structure exists");
        assert_eq!(stored.max_fee, 1_000_000);

        // Raising Platform max_fee to match LatePayment max_fee is allowed.
        let equal = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::Platform,
            200,
            100,
            1_500_000,
            true,
        )
        .expect("Platform max_fee equal to LatePayment max_fee should succeed");
        assert_eq!(equal.max_fee, 1_500_000);
    });
}

#[test]
fn cross_fee_late_payment_min_below_platform_min_rejected() {
    let env = Env::default();
    let (contract_id, admin) = setup(&env);

    env.as_contract(&contract_id, || {
        // Default Platform has min_fee = 100, max_fee = 1_000_000.
        let err = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            99,
            1_000_000,
            true,
        )
        .unwrap_err();
        assert_eq!(err, QuickLendXError::InvalidFeeConfiguration);

        // LatePayment min_fee equal to Platform min_fee succeeds.
        let ok = FeeManager::update_fee_structure(
            &env,
            &admin,
            FeeType::LatePayment,
            200,
            100,
            1_000_000,
            true,
        )
        .expect("LatePayment min_fee equal to Platform min_fee should succeed");
        assert_eq!(ok.min_fee, 100);
    });
}
