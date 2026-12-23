//! Multi-currency whitelist: admin-managed list of token addresses allowed for invoice currency.
//! Rejects invoice creation and bids for non-whitelisted tokens (e.g. USDC, EURC, stablecoins).
//!
//! ## Empty-list semantics
//! When the whitelist contains **zero** entries every currency is accepted.  This preserves
//! backward compatibility for deployments that have not yet configured a whitelist.  The moment
//! at least one currency is added, the list becomes restrictive.
//!
//! ## Authorization model
//! All write operations require **two** independent checks:
//! 1. `AdminStorage::get_admin` - verifies an admin has been initialised and retrieves it.
//! 2. `admin.require_auth()` - the Soroban host enforces that the transaction is signed by
//!    that address.  Neither check alone is sufficient.
//!
use crate::admin::AdminStorage;
use crate::errors::QuickLendXError;
use soroban_sdk::{symbol_short, Address, Env, String, Vec};

const WHITELIST_KEY: soroban_sdk::Symbol = symbol_short!("curr_wl");
const GENERATION_KEY: soroban_sdk::Symbol = symbol_short!("cur_gen");

/// Currency whitelist storage and operations.
pub struct CurrencyWhitelist;

impl CurrencyWhitelist {
    /// Add a token address to the whitelist (admin only).
    ///
    /// # Parameters
    /// - `env`      - Soroban execution environment.
    /// - `admin`    - Address that must match the stored contract admin.
    /// - `currency` - Token contract address to allow.
    ///
    /// # Behaviour
    /// - **Idempotent**: if `currency` is already present the call succeeds without
    ///   modifying state.
    /// - Both the storage admin check and `require_auth()` must pass.
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin or no admin is set.
    /// - `InvalidCurrency` - `currency` is the admin address, zero address, or self.
    pub fn add_currency(
        env: &Env,
        admin: &Address,
        currency: &Address,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin(env, admin)?;

        // Ensure currency is not a reserved address
        let zero = Self::zero_address(env);
        if currency == admin || currency == &zero || currency == &env.current_contract_address() {
            return Err(QuickLendXError::InvalidCurrency);
        }

        let mut list = Self::get_whitelisted_currencies(env);
        if list.iter().any(|a| a == *currency) {
            return Ok(()); // idempotent: already present
        }
        list.push_back(currency.clone());
        env.storage().instance().set(&WHITELIST_KEY, &list);
        crate::storage::InvariantIndex::add_currency(env, currency);
        Self::bump_generation(env);
        Ok(())
    }

    /// Add multiple token addresses to the whitelist in a single admin call.
    ///
    /// # Parameters
    /// - `env`        - Soroban execution environment.
    /// - `admin`      - Address that must match the stored contract admin.
    /// - `currencies` - Token contract addresses to add.
    ///
    /// # Behaviour
    /// - Returns a `Vec<bool>` of the same length as `currencies`:
    ///   `true` at index i = currency[i] was newly added;
    ///   `false` at index i = currency[i] was already present (idempotent, skipped).
    /// - Duplicates within the input are handled against the evolving list:
    ///   the first occurrence is added (`true`), subsequent occurrences are skipped (`false`).
    /// - Empty input returns an empty result with no storage write.
    /// - Admin auth is enforced before any mutation.
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin.
    /// - `OperationNotAllowed` - no admin has been initialised.
    pub fn add_currencies_batch(
        env: &Env,
        admin: &Address,
        currencies: &Vec<Address>,
    ) -> Result<Vec<bool>, QuickLendXError> {
        AdminStorage::require_admin(env, admin)?;

        // Reject reserved addresses in batch
        let zero = Self::zero_address(env);
        let contract_addr = env.current_contract_address();
        for currency in currencies.iter() {
            if currency == *admin || currency == zero || currency == contract_addr {
                return Err(QuickLendXError::InvalidCurrency);
            }
        }

        let mut results: Vec<bool> = Vec::new(env);
        if currencies.is_empty() {
            return Ok(results);
        }

        let mut list = Self::get_whitelisted_currencies(env);
        let mut any_added = false;

        for currency in currencies.iter() {
            if list.iter().any(|a| a == currency) {
                results.push_back(false);
            } else {
                list.push_back(currency.clone());
                results.push_back(true);
                any_added = true;
            }
        }

        if any_added {
            env.storage().instance().set(&WHITELIST_KEY, &list);
            let mut index = 0;
            for currency in currencies.iter() {
                if results.get(index).unwrap_or(false) {
                    crate::storage::InvariantIndex::add_currency(env, &currency);
                }
                index = index.saturating_add(1);
            }
            Self::bump_generation(env);
        }

        Ok(results)
    }

    /// Remove a token address from the whitelist (admin only).
    ///
    /// # Parameters
    /// - `env`      - Soroban execution environment.
    /// - `admin`    - Address that must match the stored contract admin.
    /// - `currency` - Token contract address to remove.
    ///
    /// # Behaviour
    /// - **No-op when absent**: if `currency` is not in the list the call succeeds and
    ///   state is unchanged.
    /// - Rebuilds the list without the target address in a single pass.
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin or no admin is set.
    pub fn remove_currency(
        env: &Env,
        admin: &Address,
        currency: &Address,
    ) -> Result<(), QuickLendXError> {
        let current_admin = AdminStorage::get_admin(env).ok_or(QuickLendXError::NotAdmin)?;
        if *admin != current_admin {
            return Err(QuickLendXError::NotAdmin);
        }
        admin.require_auth();

        let list = Self::get_whitelisted_currencies(env);
        let old_len = list.len();
        let mut new_list = Vec::new(env);
        for a in list.iter() {
            if a != *currency {
                new_list.push_back(a);
            }
        }
        env.storage().instance().set(&WHITELIST_KEY, &new_list);
        if new_list.len() != old_len {
            crate::storage::InvariantIndex::remove_currency(env, currency);
            Self::bump_generation(env);
        }
        Ok(())
    }

    /// Remove multiple token addresses from the whitelist in a single admin call.
    ///
    /// # Parameters
    /// - `env`        - Soroban execution environment.
    /// - `admin`      - Address that must match the stored contract admin.
    /// - `currencies` - Token contract addresses to remove.
    ///
    /// # Behaviour
    /// - Returns a `Vec<bool>` of the same length as `currencies`:
    ///   `true` at index i = currency[i] was present and has been removed;
    ///   `false` at index i = currency[i] was not in the whitelist (no-op for that item).
    /// - If the same address appears more than once in the input, all positions return
    ///   `true` when the address was present, but the physical removal happens only once.
    /// - Empty input returns an empty result with no storage write.
    /// - Admin auth is enforced before any mutation.
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin or no admin is set.
    pub fn remove_currencies_batch(
        env: &Env,
        admin: &Address,
        currencies: &Vec<Address>,
    ) -> Result<Vec<bool>, QuickLendXError> {
        let current_admin = AdminStorage::get_admin(env).ok_or(QuickLendXError::NotAdmin)?;
        if *admin != current_admin {
            return Err(QuickLendXError::NotAdmin);
        }
        admin.require_auth();

        let mut results: Vec<bool> = Vec::new(env);
        if currencies.is_empty() {
            return Ok(results);
        }

        let list = Self::get_whitelisted_currencies(env);
        let mut to_remove: Vec<Address> = Vec::new(env);

        for currency in currencies.iter() {
            let was_present = list.iter().any(|a| a == currency);
            results.push_back(was_present);
            if was_present && !to_remove.iter().any(|a: Address| a == currency) {
                to_remove.push_back(currency.clone());
            }
        }

        if !to_remove.is_empty() {
            let mut new_list: Vec<Address> = Vec::new(env);
            for a in list.iter() {
                if !to_remove.iter().any(|r: Address| r == a) {
                    new_list.push_back(a);
                }
            }
            env.storage().instance().set(&WHITELIST_KEY, &new_list);
            for currency in to_remove.iter() {
                crate::storage::InvariantIndex::remove_currency(env, &currency);
            }
            Self::bump_generation(env);
        }

        Ok(results)
    }

    /// Return `true` if `currency` is present in the whitelist.
    ///
    /// # Parameters
    /// - `env`      - Soroban execution environment.
    /// - `currency` - Token contract address to test.
    ///
    /// # Security
    /// Read-only; no authentication required.  Does **not** apply the empty-list bypass
    /// rule - use `require_allowed_currency` for enforcement.
    pub fn is_allowed_currency(env: &Env, currency: &Address) -> bool {
        let list = Self::get_whitelisted_currencies(env);
        list.iter().any(|a| a == *currency)
    }

    /// Return the full whitelist as stored.
    ///
    /// Returns an empty `Vec` when no whitelist has been persisted yet.
    pub fn get_whitelisted_currencies(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&WHITELIST_KEY)
            .unwrap_or_else(|| Vec::new(env))
    }

    /// Returns the canonical zero address used for validation.
    fn zero_address(env: &Env) -> Address {
        Address::from_string(&String::from_str(
            env,
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        ))
    }

    /// Assert that `currency` is permitted, respecting empty-list backward compatibility.
    ///
    /// # Parameters
    /// - `env`      - Soroban execution environment.
    /// - `currency` - Token contract address being validated.
    ///
    /// # Behaviour
    /// - When the whitelist is **empty** the call succeeds unconditionally (allow-all mode).
    /// - When the whitelist is **non-empty** the currency must appear in it.
    ///
    /// # Errors
    /// - `InvalidCurrency` - whitelist is non-empty and `currency` is not in it.
    pub fn require_allowed_currency(env: &Env, currency: &Address) -> Result<(), QuickLendXError> {
        let list = Self::get_whitelisted_currencies(env);
        if list.is_empty() {
            return Ok(());
        }
        if Self::is_allowed_currency(env, currency) {
            Ok(())
        } else {
            Err(QuickLendXError::InvalidCurrency)
        }
    }

    /// Atomically replace the entire whitelist (admin only).
    ///
    /// # Parameters
    /// - `env`        - Soroban execution environment.
    /// - `admin`      - Address that must match the stored contract admin.
    /// - `currencies` - New list of allowed token addresses.
    ///
    /// # Behaviour
    /// - **Atomic**: the old list is fully replaced in one storage write.
    /// - **Deduplicates**: duplicate addresses in `currencies` are silently collapsed
    ///   to a single entry, preserving first-occurrence order.
    /// - Prefer this over multiple `add_currency` calls to avoid partial-state
    ///   windows between transactions.
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin or no admin is set.
    pub fn set_currencies(
        env: &Env,
        admin: &Address,
        currencies: &Vec<Address>,
    ) -> Result<(), QuickLendXError> {
        AdminStorage::require_admin(env, admin)?;

        let mut deduped: Vec<Address> = Vec::new(env);
        for currency in currencies.iter() {
            if !deduped.iter().any(|a| a == currency) {
                deduped.push_back(currency);
            }
        }
        if deduped != Self::get_whitelisted_currencies(env) {
            env.storage().instance().set(&WHITELIST_KEY, &deduped);
            crate::storage::InvariantIndex::replace_currencies(env, &deduped);
            Self::bump_generation(env);
        }
        Ok(())
    }

    /// Clear the entire whitelist (admin only).
    ///
    /// # Parameters
    /// - `env`   - Soroban execution environment.
    /// - `admin` - Address that must match the stored contract admin.
    ///
    /// # Behaviour
    /// After this call `currency_count()` returns 0 and `require_allowed_currency`
    /// succeeds for every token (empty-list backward-compat rule).
    ///
    /// # Errors
    /// - `NotAdmin` - `admin` does not match the stored admin or no admin is set.
    pub fn clear_currencies(env: &Env, admin: &Address) -> Result<(), QuickLendXError> {
        let current_admin = AdminStorage::get_admin(env).ok_or(QuickLendXError::NotAdmin)?;
        if *admin != current_admin {
            return Err(QuickLendXError::NotAdmin);
        }
        admin.require_auth();

        if !Self::get_whitelisted_currencies(env).is_empty() {
            env.storage()
                .instance()
                .set(&WHITELIST_KEY, &Vec::<Address>::new(env));
            crate::storage::InvariantIndex::replace_currencies(env, &Vec::new(env));
            Self::bump_generation(env);
        }
        Ok(())
    }

    /// Return the number of whitelisted currencies.
    pub fn currency_count(env: &Env) -> u32 {
        Self::get_whitelisted_currencies(env).len()
    }

    fn generation(env: &Env) -> u64 {
        env.storage().instance().get(&GENERATION_KEY).unwrap_or(0)
    }

    fn bump_generation(env: &Env) {
        let next = Self::generation(env).saturating_add(1);
        env.storage().instance().set(&GENERATION_KEY, &next);
    }

    /// Return an opaque-cursor page of the whitelist.
    /// @param env The contract environment
    /// @param cursor Opaque cursor from the previous page, if any
    /// @param limit Maximum number of results to return (capped at MAX_QUERY_LIMIT)
    /// @return [`CursorAddressPage`] with items, total_count, has_more, and next_cursor
    /// @dev Enforces MAX_QUERY_LIMIT hard cap for security and performance
    pub fn get_whitelisted_currencies_paged(
        env: &Env,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<crate::types::CursorAddressPage, crate::errors::QuickLendXError> {
        let list = Self::get_whitelisted_currencies(env);
        let total_count = list.len();
        let generation = Self::generation(env);
        let offset = match cursor {
            Some(raw) => {
                let decoded = crate::pagination::decode_soroban_cursor(&raw)?;
                decoded.require_stable(generation)?;
                decoded.offset
            }
            None => 0,
        };

        let mut page: Vec<Address> = Vec::new(env);
        let (start, end) = crate::pagination::calculate_safe_bounds(offset, limit, total_count);
        let mut idx = start;
        while idx < end {
            if let Some(addr) = list.get(idx) {
                page.push_back(addr);
            }
            idx = idx.saturating_add(1);
        }

        let (_, has_more) = crate::pagination::pagination_metadata(offset, limit, total_count);
        let capped_limit = crate::pagination::cap_query_limit(limit);
        let next_cursor = if has_more {
            Some(crate::pagination::encode_soroban_cursor(
                env,
                crate::pagination::Cursor::new(start.saturating_add(capped_limit), generation),
            ))
        } else {
            None
        };
        Ok(crate::types::CursorAddressPage {
            items: page,
            total_count,
            has_more,
            next_cursor,
        })
    }

    /// Offset compatibility alias. Prefer `get_whitelisted_currencies_paged`.
    #[deprecated(note = "use get_whitelisted_currencies_paged with an opaque cursor")]
    pub fn get_whitelisted_currency_offset(
        env: &Env,
        offset: u32,
        limit: u32,
    ) -> crate::types::PaginatedCurrencies {
        let list = Self::get_whitelisted_currencies(env);
        let total_count = list.len();
        let mut page = Vec::new(env);
        let (start, end) = crate::pagination::calculate_safe_bounds(offset, limit, total_count);
        for idx in start..end {
            if let Some(address) = list.get(idx) {
                page.push_back(address);
            }
        }
        let (_, has_more) = crate::pagination::pagination_metadata(offset, limit, total_count);
        crate::types::PaginatedCurrencies {
            items: page,
            total_count,
            has_more,
        }
    }
}
