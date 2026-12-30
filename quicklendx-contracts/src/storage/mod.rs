//! Storage management for the QuickLendX invoice factoring protocol.
//!
//! This module defines storage keys, indexing strategies, and storage operations
//! for efficient data retrieval and management across submodules.

pub mod bid;
pub mod config;
pub mod investment;
pub mod invoice;
pub mod invariant_index;
pub mod migration;

pub use bid::*;
pub use config::*;
pub use investment::*;
pub use invoice::*;
pub use invariant_index::*;
pub use migration::*;

use soroban_sdk::{contracttype, Address, BytesN, Env, String, Vec};

/// Maximum number of primary records inspected by one storage-integrity page.
pub const MAX_INTEGRITY_AUDIT_PAGE: u32 = 50;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuditDomain {
    Invoices,
    Bids,
    Investments,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IntegrityIssue {
    OrphanId,
    MissingFromStatusIndex,
    TerminalInActiveIndex,
    MissingFromInvestorIndex,
    MissingFromInvoiceIndex,
    StatusMismatch,
    InvestorMismatch,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntegrityFinding {
    pub kind: IntegrityIssue,
    pub id: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntegrityAuditPage {
    pub findings: Vec<IntegrityFinding>,
    pub next_cursor: Option<String>,
}

/// Counter and configuration keys for the contract.
///
/// # BREAKING: Rename Requires Migration
///
/// Each method here produces a storage key persisted on-chain.  Renaming the
/// inner `symbol_short!` string is a **breaking change**: the value stored under
/// the old key becomes permanently unreadable.  See `docs/storage-key-stability.md`
/// for the migration checklist.
pub struct StorageKeys;

/// Secondary indexes for efficient querying.
///
/// # BREAKING: Rename Requires Migration
///
/// Every method in this struct produces a storage key that is persisted on-chain.
/// Renaming the inner `symbol_short!` string in **any** method is a **breaking change**:
/// existing contract data stored under the old key becomes permanently unreachable
/// (orphaned) unless a migration function explicitly copies it to the new key.
pub struct Indexes;

/// Primary storage key namespace for core entities.
///
/// # BREAKING: Rename Requires Migration
///
/// Renaming a variant discriminant (e.g., `Invoice` -> `Inv`) changes the
/// XDR encoding of every key in that variant, orphaning all existing records.
#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Invoice(BytesN<32>),
    Bid(BytesN<32>),
    Investment(BytesN<32>),
    FrozenInvoice(BytesN<32>),
    FreezeInfo(BytesN<32>),
    EscrowExtension(BytesN<32>),
    InvestorFreezeInfo(Address),
    PerInvestorPositionCap(BytesN<32>),
    /// Content-addressed dispute evidence bound to its owning invoice.
    DisputeEvidence(BytesN<32>),
}

/// Bounded integrity auditing for storage indexes.
pub struct StorageIntegrityAudit;

impl StorageIntegrityAudit {
    /// Test-only compatibility loop. Production callers must use `audit_page`.
    pub fn audit_all(env: &Env) -> Result<(), Vec<String>> {
        let mut errors = Vec::new(env);
        for domain in [
            AuditDomain::Invoices,
            AuditDomain::Bids,
            AuditDomain::Investments,
        ] {
            let mut cursor = None;
            loop {
                let page = match Self::audit_page(env, domain, cursor, MAX_INTEGRITY_AUDIT_PAGE) {
                    Ok(page) => page,
                    Err(_) => {
                        errors.push_back(String::from_str(env, "Integrity audit failed"));
                        break;
                    }
                };
                for finding in page.findings.iter() {
                    errors.push_back(String::from_str(env, "Integrity finding"));
                }
                if page.next_cursor.is_none() {
                    break;
                }
                cursor = page.next_cursor;
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    pub fn audit_invoice_integrity(env: &Env) -> Result<(), Vec<String>> {
        Self::audit_domain_compat(env, AuditDomain::Invoices)
    }

    pub fn audit_bid_integrity(env: &Env) -> Result<(), Vec<String>> {
        Self::audit_domain_compat(env, AuditDomain::Bids)
    }

    pub fn audit_investment_integrity(env: &Env) -> Result<(), Vec<String>> {
        Self::audit_domain_compat(env, AuditDomain::Investments)
    }

    fn audit_domain_compat(env: &Env, domain: AuditDomain) -> Result<(), Vec<String>> {
        let mut errors = Vec::new(env);
        let mut cursor = None;
        loop {
            let page = Self::audit_page(env, domain, cursor, MAX_INTEGRITY_AUDIT_PAGE)
                .map_err(|_| {
                    let mut error = Vec::new(env);
                    error.push_back(String::from_str(env, "Integrity audit failed"));
                    error
                })?;
            for _ in page.findings.iter() {
                errors.push_back(String::from_str(env, "Integrity finding"));
            }
            if page.next_cursor.is_none() {
                break;
            }
            cursor = page.next_cursor;
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    pub fn audit_page(
        env: &Env,
        domain: AuditDomain,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<IntegrityAuditPage, crate::errors::QuickLendXError> {
        let limit = if limit == 0 {
            1
        } else {
            limit.min(MAX_INTEGRITY_AUDIT_PAGE)
        };
        let current = 0u64;
        let offset = match cursor {
            Some(raw) => {
                let parsed = crate::pagination::decode_soroban_cursor(&raw)?;
                parsed.require_stable(current)?;
                parsed.offset
            }
            None => 0,
        };
        let (findings, total) = match domain {
            AuditDomain::Invoices => Self::audit_invoice_page(env, offset, limit),
            AuditDomain::Bids => Self::audit_bid_page(env, offset, limit),
            AuditDomain::Investments => Self::audit_investment_page(env, offset, limit),
        };
        let next_offset = offset.saturating_add(limit).min(total);
        let next_cursor = if next_offset < total {
            Some(crate::pagination::encode_soroban_cursor(
                env,
                crate::pagination::Cursor::new(next_offset, current),
            ))
        } else {
            None
        };
        Ok(IntegrityAuditPage { findings, next_cursor })
    }

    fn audit_invoice_page(env: &Env, offset: u32, limit: u32) -> (Vec<IntegrityFinding>, u32) {
        let ids = InvoiceStorage::get_all_invoice_ids(env);
        let total = ids.len();
        let mut findings = Vec::new(env);
        let start = offset.min(total);
        let end = start.saturating_add(limit).min(total);
        let mut index = start;
        while index < end {
            if let Some(id) = ids.get(index) {
                match InvoiceStorage::get(env, &id) {
                    None => findings.push_back(IntegrityFinding {
                        kind: IntegrityIssue::OrphanId,
                        id,
                    }),
                    Some(invoice) => {
                        let status_ids = InvoiceStorage::get_by_status(env, invoice.status);
                        if !status_ids.iter().any(|status_id| status_id == id) {
                            findings.push_back(IntegrityFinding {
                                kind: IntegrityIssue::MissingFromStatusIndex,
                                id,
                            });
                        }
                    }
                }
            }
            index = index.saturating_add(1);
        }
        (findings, total)
    }

    fn audit_bid_page(env: &Env, offset: u32, limit: u32) -> (Vec<IntegrityFinding>, u32) {
        let ids = BidStorage::get_existing_bids_page(env, offset, limit);
        let total = BidStorage::get_all_bids_count(env);
        let mut findings = Vec::new(env);
        let mut index = 0u32;
        while index < ids.len() {
            if let Some(id) = ids.get(index) {
                match BidStorage::get_bid(env, &id) {
                    None => findings.push_back(IntegrityFinding {
                        kind: IntegrityIssue::OrphanId,
                        id,
                    }),
                    Some(bid) => {
                        if !BidStorage::get_bids_by_investor_all(env, &bid.investor)
                            .iter()
                            .any(|investor_id| investor_id == id)
                        {
                            findings.push_back(IntegrityFinding {
                                kind: IntegrityIssue::MissingFromInvestorIndex,
                                id: id.clone(),
                            });
                        }
                        if !BidStorage::get_bids_for_invoice(env, &bid.invoice_id)
                            .iter()
                            .any(|invoice_id| invoice_id == id)
                        {
                            findings.push_back(IntegrityFinding {
                                kind: IntegrityIssue::MissingFromInvoiceIndex,
                                id: id.clone(),
                            });
                        }
                    }
                }
            }
            index = index.saturating_add(1);
        }
        (findings, total)
    }

    fn audit_investment_page(env: &Env, offset: u32, limit: u32) -> (Vec<IntegrityFinding>, u32) {
        let ids = InvestmentStorage::get_active_investment_ids_page(env, offset, limit);
        let total = InvestmentStorage::get_active_investment_ids(env).len();
        let mut findings = Vec::new(env);
        let mut index = 0u32;
        while index < ids.len() {
            if let Some(id) = ids.get(index) {
                match InvestmentStorage::get(env, &id) {
                    None => findings.push_back(IntegrityFinding {
                        kind: IntegrityIssue::OrphanId,
                        id,
                    }),
                    Some(investment) => {
                        if investment.status != crate::types::InvestmentStatus::Active {
                            findings.push_back(IntegrityFinding {
                                kind: IntegrityIssue::TerminalInActiveIndex,
                                id: id.clone(),
                            });
                        }
                        if !InvestmentStorage::get_by_investor(env, &investment.investor)
                            .iter()
                            .any(|investor_id| investor_id == id)
                        {
                            findings.push_back(IntegrityFinding {
                                kind: IntegrityIssue::MissingFromInvestorIndex,
                                id: id.clone(),
                            });
                        }
                    }
                }
            }
            index = index.saturating_add(1);
        }
        (findings, total)
    }
}
