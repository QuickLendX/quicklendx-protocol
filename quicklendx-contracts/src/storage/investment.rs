//! Investment storage operations and index management.

use soroban_sdk::{symbol_short, Address, BytesN, Env, Symbol, Vec};

use crate::types::{Investment, InvestmentStatus};
use super::{Indexes, StorageKeys};

pub use crate::investment::InvestmentStorage;

impl StorageKeys {
    /// **Storage class**: Persistent  
    /// **BREAKING**: Renaming `"inv_cnt"` resets the investment counter on all deployed contracts.
    pub fn investment_count() -> Symbol {
        symbol_short!("inv_cnt")
    }
}

impl Indexes {
    /// Returns the persistent storage key for the investment list attached to an invoice.
    ///
    /// **Storage class**: Persistent  
    /// **BREAKING**: Renaming `"invst_inv"` orphans all per-invoice investment indexes.
    pub fn investments_by_invoice(invoice_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
        (symbol_short!("invst_inv"), invoice_id.clone())
    }

    /// Returns the persistent storage key for the investment list owned by an investor.
    ///
    /// **Storage class**: Persistent  
    /// **BREAKING**: Renaming `"inv_invst"` orphans all per-investor investment indexes.
    pub fn investments_by_investor(investor: &Address) -> (Symbol, Address) {
        (symbol_short!("inv_invst"), investor.clone())
    }

    /// Returns the persistent storage key for the investment list in a given status bucket.
    ///
    /// **Storage class**: Persistent  
    /// **BREAKING**: Renaming any status symbol or `"inv_st"` here orphans that index.
    /// Note: this shares the `"inv_st"` prefix with `invoices_by_status`; the second
    /// tuple element (the status symbol) acts as the discriminator.
    pub fn investments_by_status(status: InvestmentStatus) -> (Symbol, Symbol) {
        let status_symbol = match status {
            InvestmentStatus::Active => symbol_short!("active"),
            InvestmentStatus::Withdrawn => symbol_short!("withdrawn"),
            InvestmentStatus::Completed => symbol_short!("completed"),
            InvestmentStatus::Defaulted => symbol_short!("defaulted"),
            InvestmentStatus::Refunded => symbol_short!("refunded"),
        };
        (symbol_short!("inv_st"), status_symbol)
    }

}

