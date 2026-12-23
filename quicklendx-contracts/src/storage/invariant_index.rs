//! Segmented indexes used by the resumable invariant checks.

use soroban_sdk::{contracttype, Address, BytesN, Env, IntoVal, TryFromVal, Val, Vec};

use crate::types::InvoiceStatus;

#[derive(Clone)]
#[contracttype]
enum InvariantIndexKey {
    InvoiceCount,
    Invoice(u32),
    StatusCount(InvoiceStatus),
    Status(InvoiceStatus, u32),
    InvestmentCount,
    Investment(u32),
    CurrencyCount,
    Currency(u32),
    InvoiceStatusOf(BytesN<32>),
    InvoicePosition(BytesN<32>),
    InvestmentPosition(BytesN<32>),
    CurrencyPosition(Address),
    StatusPosition(InvoiceStatus, BytesN<32>),
    InvoiceIndexed(BytesN<32>),
    InvestmentIndexed(BytesN<32>),
    CurrencyIndexed(Address),
    HeldRunSum(u64, Address),
    Ready,
    Generation,
}

pub struct InvariantIndex;

fn persistent_get<K, V>(env: &Env, key: &K) -> Option<V>
where
    K: IntoVal<Env, Val>,
    V: TryFromVal<Env, Val>,
{
    let value = env.storage().persistent().get(key);
    if value.is_some() {
        crate::storage::extend_persistent_ttl(env, key);
    }
    value
}

fn persistent_set<K, V>(env: &Env, key: &K, value: &V)
where
    K: IntoVal<Env, Val>,
    V: IntoVal<Env, Val>,
{
    env.storage().persistent().set(key, value);
    crate::storage::extend_persistent_ttl(env, key);
}

fn persistent_remove<K>(env: &Env, key: &K)
where
    K: IntoVal<Env, Val>,
{
    env.storage().persistent().remove(key);
}

fn persistent_has<K>(env: &Env, key: &K) -> bool
where
    K: IntoVal<Env, Val>,
{
    let exists = env.storage().persistent().has(key);
    if exists {
        crate::storage::extend_persistent_ttl(env, key);
    }
    exists
}

impl InvariantIndex {
    pub fn add_run_held_sum(env: &Env, run_id: u64, currency: &Address, amount: i128) -> bool {
        let key = InvariantIndexKey::HeldRunSum(run_id, currency.clone());
        let current: i128 = env.storage().temporary().get(&key).unwrap_or(0);
        let Some(next) = current.checked_add(amount) else {
            return false;
        };
        env.storage().temporary().set(&key, &next);
        true
    }

    pub fn get_run_held_sum(env: &Env, run_id: u64, currency: &Address) -> i128 {
        env.storage()
            .temporary()
            .get(&InvariantIndexKey::HeldRunSum(run_id, currency.clone()))
            .unwrap_or(0)
    }

    pub fn clear_run_held_sum(env: &Env, run_id: u64, currency: &Address) {
        env.storage()
            .temporary()
            .remove(&InvariantIndexKey::HeldRunSum(run_id, currency.clone()));
    }

    pub fn generation(env: &Env) -> u64 {
        persistent_get(env, &InvariantIndexKey::Generation).unwrap_or(0)
    }

    pub fn is_ready(env: &Env) -> bool {
        persistent_get(env, &InvariantIndexKey::Ready).unwrap_or(false)
    }

    pub fn set_ready(env: &Env, ready: bool) {
        persistent_set(env, &InvariantIndexKey::Ready, &ready);
    }

    fn bump_generation(env: &Env) {
        let next = Self::generation(env).saturating_add(1);
        persistent_set(env, &InvariantIndexKey::Generation, &next);
    }

    pub fn touch(env: &Env) {
        Self::bump_generation(env);
    }

    pub fn add_invoice(env: &Env, id: &BytesN<32>, status: InvoiceStatus) {
        if persistent_has(env, &InvariantIndexKey::InvoiceIndexed(id.clone())) {
            return;
        }
        Self::append_bytes32(env, InvariantIndexKey::InvoiceCount, id);
        Self::append_status_id(env, status, id);
        persistent_set(env, &InvariantIndexKey::InvoiceIndexed(id.clone()), &true);
        persistent_set(
            env,
            &InvariantIndexKey::InvoiceStatusOf(id.clone()),
            &status,
        );
        Self::bump_generation(env);
    }

    pub fn change_invoice_status(
        env: &Env,
        id: &BytesN<32>,
        old_status: InvoiceStatus,
        new_status: InvoiceStatus,
    ) {
        if old_status == new_status {
            return;
        }
        if !persistent_has(env, &InvariantIndexKey::InvoiceIndexed(id.clone())) {
            Self::add_invoice(env, id, new_status);
            return;
        }
        Self::remove_status_id(env, old_status, id);
        Self::append_status_id(env, new_status, id);
        persistent_set(
            env,
            &InvariantIndexKey::InvoiceStatusOf(id.clone()),
            &new_status,
        );
        Self::bump_generation(env);
    }

    pub fn remove_invoice(env: &Env, id: &BytesN<32>, status: InvoiceStatus) {
        Self::remove_bytes32(env, InvariantIndexKey::InvoiceCount, id);
        Self::remove_status_id(env, status, id);
        persistent_remove(env, &InvariantIndexKey::InvoiceStatusOf(id.clone()));
        persistent_remove(env, &InvariantIndexKey::InvoiceIndexed(id.clone()));
        Self::bump_generation(env);
    }

    pub fn invoice_index_status(env: &Env, id: &BytesN<32>) -> Option<InvoiceStatus> {
        persistent_get(env, &InvariantIndexKey::InvoiceStatusOf(id.clone()))
    }

    pub fn invoice_status_index_matches(env: &Env, id: &BytesN<32>, status: InvoiceStatus) -> bool {
        if Self::invoice_index_status(env, id) != Some(status) {
            return false;
        }
        let Some(position) =
            persistent_get::<_, u32>(env, &InvariantIndexKey::StatusPosition(status, id.clone()))
        else {
            return false;
        };
        persistent_get::<_, BytesN<32>>(env, &InvariantIndexKey::Status(status, position)).as_ref()
            == Some(id)
    }

    pub fn invoice_position_matches(env: &Env, id: &BytesN<32>, position: u32) -> bool {
        persistent_get::<_, u32>(env, &InvariantIndexKey::InvoicePosition(id.clone()))
            == Some(position)
    }

    pub fn status_counts_match_invoice_count(env: &Env) -> bool {
        let statuses = [
            InvoiceStatus::Pending,
            InvoiceStatus::Verified,
            InvoiceStatus::Funded,
            InvoiceStatus::Paid,
            InvoiceStatus::Defaulted,
            InvoiceStatus::Cancelled,
            InvoiceStatus::Refunded,
        ];
        let mut status_total = 0u32;
        for status in statuses {
            let count: u32 =
                persistent_get(env, &InvariantIndexKey::StatusCount(status)).unwrap_or(0);
            let Some(next) = status_total.checked_add(count) else {
                return false;
            };
            status_total = next;
        }
        let invoice_count: u32 = persistent_get(env, &InvariantIndexKey::InvoiceCount).unwrap_or(0);
        status_total == invoice_count
    }

    pub fn invoice_page(env: &Env, offset: u32, limit: u32) -> (Vec<Option<BytesN<32>>>, u32) {
        Self::bytes32_page(env, InvariantIndexKey::InvoiceCount, offset, limit)
    }

    pub fn invoice_count(env: &Env) -> u32 {
        persistent_get(env, &InvariantIndexKey::InvoiceCount).unwrap_or(0)
    }

    pub fn status_page(
        env: &Env,
        status: InvoiceStatus,
        offset: u32,
        limit: u32,
    ) -> (Vec<Option<BytesN<32>>>, u32) {
        Self::bytes32_page(env, InvariantIndexKey::StatusCount(status), offset, limit)
    }

    pub fn add_investment(env: &Env, id: &BytesN<32>) {
        if persistent_has(env, &InvariantIndexKey::InvestmentIndexed(id.clone())) {
            return;
        }
        Self::append_bytes32(env, InvariantIndexKey::InvestmentCount, id);
        persistent_set(
            env,
            &InvariantIndexKey::InvestmentIndexed(id.clone()),
            &true,
        );
        Self::bump_generation(env);
    }

    pub fn remove_investment(env: &Env, id: &BytesN<32>) {
        Self::remove_bytes32(env, InvariantIndexKey::InvestmentCount, id);
        persistent_remove(env, &InvariantIndexKey::InvestmentIndexed(id.clone()));
        Self::bump_generation(env);
    }

    pub fn investment_page(env: &Env, offset: u32, limit: u32) -> (Vec<Option<BytesN<32>>>, u32) {
        Self::bytes32_page(env, InvariantIndexKey::InvestmentCount, offset, limit)
    }

    pub fn investment_count(env: &Env) -> u32 {
        persistent_get(env, &InvariantIndexKey::InvestmentCount).unwrap_or(0)
    }

    pub fn add_currency(env: &Env, currency: &Address) {
        if persistent_has(env, &InvariantIndexKey::CurrencyIndexed(currency.clone())) {
            return;
        }
        let count_key = InvariantIndexKey::CurrencyCount;
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        persistent_set(env, &InvariantIndexKey::Currency(count), currency);
        persistent_set(
            env,
            &InvariantIndexKey::CurrencyPosition(currency.clone()),
            &count,
        );
        persistent_set(env, &count_key, &count.saturating_add(1));
        persistent_set(
            env,
            &InvariantIndexKey::CurrencyIndexed(currency.clone()),
            &true,
        );
        Self::bump_generation(env);
    }

    pub fn remove_currency(env: &Env, currency: &Address) {
        let count_key = InvariantIndexKey::CurrencyCount;
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let Some(position) =
            persistent_get::<_, u32>(env, &InvariantIndexKey::CurrencyPosition(currency.clone()))
        else {
            return;
        };
        if position >= count {
            return;
        }
        let last_position = count - 1;
        if position != last_position {
            if let Some(last_currency) =
                persistent_get::<_, Address>(env, &InvariantIndexKey::Currency(last_position))
            {
                persistent_set(env, &InvariantIndexKey::Currency(position), &last_currency);
                persistent_set(
                    env,
                    &InvariantIndexKey::CurrencyPosition(last_currency),
                    &position,
                );
            }
        }
        persistent_remove(env, &InvariantIndexKey::Currency(last_position));
        persistent_remove(env, &InvariantIndexKey::CurrencyIndexed(currency.clone()));
        persistent_remove(env, &InvariantIndexKey::CurrencyPosition(currency.clone()));
        persistent_set(env, &count_key, &(count - 1));
        Self::bump_generation(env);
    }

    pub fn replace_currencies(env: &Env, currencies: &Vec<Address>) {
        let (current, count) = Self::currency_page(env, 0, u32::MAX);
        let mut current_values = Vec::new(env);
        for maybe_currency in current.iter() {
            if let Some(currency) = maybe_currency {
                persistent_remove(env, &InvariantIndexKey::CurrencyIndexed(currency.clone()));
                persistent_remove(env, &InvariantIndexKey::CurrencyPosition(currency.clone()));
                current_values.push_back(currency);
            }
        }
        let mut index = 0;
        while index < count {
            persistent_remove(env, &InvariantIndexKey::Currency(index));
            index = index.saturating_add(1);
        }
        persistent_set(env, &InvariantIndexKey::CurrencyCount, &0u32);
        for currency in currencies.iter() {
            Self::add_currency(env, &currency);
        }
        if current_values != *currencies {
            Self::bump_generation(env);
        }
    }

    pub fn currency_page(env: &Env, offset: u32, limit: u32) -> (Vec<Option<Address>>, u32) {
        let count_key = InvariantIndexKey::CurrencyCount;
        let total: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let mut items = Vec::new(env);
        let start = offset.min(total);
        let end = start.saturating_add(limit).min(total);
        let mut index = start;
        while index < end {
            items.push_back(persistent_get::<_, Address>(
                env,
                &InvariantIndexKey::Currency(index),
            ));
            index = index.saturating_add(1);
        }
        (items, total)
    }

    pub fn currency_count(env: &Env) -> u32 {
        persistent_get(env, &InvariantIndexKey::CurrencyCount).unwrap_or(0)
    }

    pub fn is_currency_indexed(env: &Env, currency: &Address) -> bool {
        persistent_has(env, &InvariantIndexKey::CurrencyIndexed(currency.clone()))
    }

    fn append_bytes32(env: &Env, count_key: InvariantIndexKey, id: &BytesN<32>) {
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let entry_key = Self::entry_key(&count_key, count);
        persistent_set(env, &entry_key, id);
        persistent_set(env, &count_key, &count.saturating_add(1));
        if let Some(position_key) = Self::bytes32_position_key(&count_key, id) {
            persistent_set(env, &position_key, &count);
        }
    }

    fn append_status_id(env: &Env, status: InvoiceStatus, id: &BytesN<32>) {
        let count_key = InvariantIndexKey::StatusCount(status);
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        persistent_set(env, &InvariantIndexKey::Status(status, count), id);
        persistent_set(env, &count_key, &count.saturating_add(1));
        persistent_set(
            env,
            &InvariantIndexKey::StatusPosition(status, id.clone()),
            &count,
        );
    }

    fn remove_status_id(env: &Env, status: InvoiceStatus, id: &BytesN<32>) {
        let count_key = InvariantIndexKey::StatusCount(status);
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let Some(position) =
            persistent_get::<_, u32>(env, &InvariantIndexKey::StatusPosition(status, id.clone()))
        else {
            return;
        };
        if position >= count {
            return;
        }
        let last_position = count - 1;
        if position != last_position {
            if let Some(last_id) = persistent_get::<_, BytesN<32>>(
                env,
                &InvariantIndexKey::Status(status, last_position),
            ) {
                persistent_set(env, &InvariantIndexKey::Status(status, position), &last_id);
                persistent_set(
                    env,
                    &InvariantIndexKey::StatusPosition(status, last_id),
                    &position,
                );
            }
        }
        persistent_remove(env, &InvariantIndexKey::Status(status, last_position));
        persistent_remove(env, &InvariantIndexKey::StatusPosition(status, id.clone()));
        persistent_set(env, &count_key, &(count - 1));
    }

    fn remove_bytes32(env: &Env, count_key: InvariantIndexKey, id: &BytesN<32>) {
        let count: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let Some(position_key) = Self::bytes32_position_key(&count_key, id) else {
            return;
        };
        let Some(position) = persistent_get::<_, u32>(env, &position_key) else {
            return;
        };
        if position >= count {
            return;
        }
        let last_position = count - 1;
        if position != last_position {
            if let Some(last_id) =
                persistent_get::<_, BytesN<32>>(env, &Self::entry_key(&count_key, last_position))
            {
                persistent_set(env, &Self::entry_key(&count_key, position), &last_id);
                if let Some(last_position_key) = Self::bytes32_position_key(&count_key, &last_id) {
                    persistent_set(env, &last_position_key, &position);
                }
            }
        }
        persistent_remove(env, &Self::entry_key(&count_key, last_position));
        persistent_remove(env, &position_key);
        persistent_set(env, &count_key, &(count - 1));
    }

    fn bytes32_position_key(
        count_key: &InvariantIndexKey,
        id: &BytesN<32>,
    ) -> Option<InvariantIndexKey> {
        match count_key {
            InvariantIndexKey::InvoiceCount => Some(InvariantIndexKey::InvoicePosition(id.clone())),
            InvariantIndexKey::InvestmentCount => {
                Some(InvariantIndexKey::InvestmentPosition(id.clone()))
            }
            _ => None,
        }
    }

    fn bytes32_page(
        env: &Env,
        count_key: InvariantIndexKey,
        offset: u32,
        limit: u32,
    ) -> (Vec<Option<BytesN<32>>>, u32) {
        let total: u32 = persistent_get(env, &count_key).unwrap_or(0);
        let mut items = Vec::new(env);
        let start = offset.min(total);
        let end = start.saturating_add(limit).min(total);
        let mut index = start;
        while index < end {
            items.push_back(persistent_get::<_, BytesN<32>>(
                env,
                &Self::entry_key(&count_key, index),
            ));
            index = index.saturating_add(1);
        }
        (items, total)
    }

    fn entry_key(count_key: &InvariantIndexKey, index: u32) -> InvariantIndexKey {
        match count_key {
            InvariantIndexKey::InvoiceCount => InvariantIndexKey::Invoice(index),
            InvariantIndexKey::StatusCount(status) => InvariantIndexKey::Status(*status, index),
            InvariantIndexKey::InvestmentCount => InvariantIndexKey::Investment(index),
            _ => InvariantIndexKey::Invoice(index),
        }
    }
}
