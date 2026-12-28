//! Token transfers to, from and within the contract.

use crate::errors::QuickLendXError;
use soroban_sdk::{token, Address, Env};

/// Minimum transfer amount to prevent dust transfers.
/// Matches the test-mode MIN_TRANSFER from protocol_limits.rs.
#[cfg(not(test))]
pub const MIN_TRANSFER: i128 = 1_000_000; // 1 token (6 decimals)
#[cfg(test)]
pub const MIN_TRANSFER: i128 = 10;

/// Transfer token funds from one address to another. Uses allowance when `from` is not the contract.
///
/// # Errors
/// * [`QuickLendXError::InvalidAmount`] - `amount` is zero or negative.
/// * [`QuickLendXError::SelfTransfer`] - `from` and `to` are the same address.
/// * [`QuickLendXError::InvalidCurrency`] - `currency` is not a valid token contract
///   (failed `balance` or `allowance` call).
/// * [`QuickLendXError::InsufficientFunds`] - `from` balance is below `amount`.
/// * [`QuickLendXError::OperationNotAllowed`] - allowance granted to the contract is below `amount`.
/// * [`QuickLendXError::TokenTransferFailed`] - the underlying Stellar token `transfer` or
///   `transfer_from` call failed or panicked. No funds moved when this error is returned.
///
/// # Security
/// - Balance and allowance are checked **before** the token call so that the contract
///   never enters a partial-transfer state.
/// - When `from == to` the function is a no-op (returns `Ok(())`).

pub fn transfer_funds(
    env: &Env,
    currency: &Address,
    from: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    // Reject amounts below the minimum transfer threshold (dust prevention) or exceeding upper bound
    if !(MIN_TRANSFER..=crate::protocol_limits::MAX_INVOICE_AMOUNT).contains(&amount) {
        return Err(QuickLendXError::InvalidAmount);
    }

    if from == to {
        return Err(QuickLendXError::SelfTransfer);
    }

    execute_token_transfer(env, currency, from, to, amount)
}

/// Shared fallible token transfer logic for [`transfer_funds`] and [`transfer_funds_exact`].
fn execute_token_transfer(
    env: &Env,
    currency: &Address,
    from: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    let token_client = token::Client::new(env, currency);
    let contract_address = env.current_contract_address();

    // Ensure sufficient balance exists before attempting transfer.
    let available_balance = token_client
        .try_balance(from)
        .map_err(|_| QuickLendXError::InvalidCurrency)?
        .map_err(|_| QuickLendXError::InvalidCurrency)?;
    if available_balance < amount {
        return Err(QuickLendXError::InsufficientFunds);
    }

    if from == &contract_address {
        token_client
            .try_transfer(from, to, &amount)
            .map_err(|_| QuickLendXError::TokenTransferFailed)?
            .map_err(|_| QuickLendXError::TokenTransferFailed)?;
        return Ok(());
    }

    let allowance = token_client
        .try_allowance(from, &contract_address)
        .map_err(|_| QuickLendXError::InvalidCurrency)?
        .map_err(|_| QuickLendXError::InvalidCurrency)?;
    if allowance < amount {
        return Err(QuickLendXError::OperationNotAllowed);
    }

    token_client
        .try_transfer_from(&contract_address, from, to, &amount)
        .map_err(|_| QuickLendXError::TokenTransferFailed)?
        .map_err(|_| QuickLendXError::TokenTransferFailed)?;
    Ok(())
}

/// Internal transfer used by exact repayment allocation where the amount is the
/// precise, already-validated output of [`allocate_repayment`] (and may legitimately
/// fall below `MIN_TRANSFER`).
///
/// Same safety guarantees as [`transfer_funds`] (balance/allowance checked *before*
/// the token call, `from == to` rejected) but without the dust floor, so that the
/// investor return, platform fee, and principal legs of a repayment can be moved
/// exactly without truncation. Still enforces the upper `MAX_INVOICE_AMOUNT` bound.
pub(crate) fn transfer_funds_exact(
    env: &Env,
    currency: &Address,
    from: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), QuickLendXError> {
    if amount <= 0 {
        return Err(QuickLendXError::InvalidAmount);
    }

    if amount > crate::protocol_limits::MAX_INVOICE_AMOUNT {
        return Err(QuickLendXError::InvalidAmount);
    }

    if from == to {
        return Err(QuickLendXError::SelfTransfer);
    }

    execute_token_transfer(env, currency, from, to, amount)
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{contract, Env};

    #[contract]
    struct DummyContract;

    #[test]
    fn test_transfer_funds_non_token_address_returns_invalid_currency() {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(DummyContract, ());
        let bogus_currency = Address::generate(&env);
        let from = Address::generate(&env);
        let to = Address::generate(&env);

        let result = env.as_contract(&contract_id, || {
            transfer_funds(&env, &bogus_currency, &from, &to, MIN_TRANSFER)
        });

        assert_eq!(result, Err(QuickLendXError::InvalidCurrency));
    }
}
