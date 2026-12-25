use crate::errors::QuickLendXError;
use crate::protocol_limits::{check_string_length, MAX_FEEDBACK_LENGTH};
use crate::storage::DataKey;
use crate::verification::normalize_tag;
use soroban_sdk::{Address, BytesN, Env, String, Vec};

use crate::storage::InvoiceStorage;
pub use crate::types::{
    Dispute, DisputeResolution, DisputeStatus, Invoice, InvoiceCategory, InvoiceMetadata,
    InvoiceRating, InvoiceStatus,
};

/// Maximum normalized tags allowed per invoice.
///
/// Limiting tag cardinality prevents unbounded metadata growth and keeps
/// tag-based query/index operations predictable.
pub const MAX_INVOICE_TAGS: u32 = 10;

/// Require that the number of tags does not exceed the given cap.
///
/// Defence-in-depth: even though tag vectors are individually bounded by
/// `MAX_INVOICE_TAGS`, this helper provides a reusable, auditable check that
/// any caller can apply before appending tags. An attacker who bypasses the
/// per-vector check and floods the system with tag-heavy invoices would
/// degrade query performance and inflate on-chain storage costs. This helper
/// closes that gap by providing a single enforcement point that can be
/// dropped into any tag-mutation path.
pub fn require_max_invoice_tags(tags: &Vec<String>, cap: u32) -> Result<(), QuickLendXError> {
    if tags.len() >= cap {
        return Err(QuickLendXError::TagLimitExceeded);
    }
    Ok(())
}

/// Maximum ratings retained per invoice.
///
/// Bounding this vector prevents unbounded on-chain storage growth from
/// repeated rating submissions over time.
pub const MAX_RATINGS_PER_INVOICE: u32 = 100;

impl Invoice {
    // Constructors mirror the fixed on-chain invoice record layout.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        env: &Env,
        business: Address,
        amount: i128,
        currency: Address,
        due_date: u64,
        description: String,
        category: InvoiceCategory,
        tags: Vec<String>,
    ) -> Result<Self, QuickLendXError> {
        Self::new_with_fee_settings(
            env,
            business,
            amount,
            currency,
            due_date,
            description,
            category,
            tags,
            None,
            None,
            None,
        )
    }

    // Constructors mirror the fixed on-chain invoice record layout.
    #[allow(clippy::too_many_arguments)]
    pub fn new_with_fee_settings(
        env: &Env,
        business: Address,
        amount: i128,
        currency: Address,
        due_date: u64,
        description: String,
        category: InvoiceCategory,
        tags: Vec<String>,
        origination_fee_bps: Option<u32>,
        late_payment_penalty_bps: Option<u32>,
        early_payment_discount_bps: Option<u32>,
    ) -> Result<Self, QuickLendXError> {
        // #2432 — exact sign/ceiling validation before any state is written.
        // Semantically identical to the historical inline predicate
        // (`amount <= 0 || amount > MAX_INVOICE_AMOUNT`); see `invoice_amount`.
        crate::invoice_amount::validate_invoice_amount_ceiling(amount)?;

        if due_date <= env.ledger().timestamp() {
            return Err(QuickLendXError::InvoiceDueDateInvalid);
        }

        // Enforce the admin-managed currency whitelist. An empty whitelist
        // keeps the historical allow-all behaviour.
        crate::currency::CurrencyWhitelist::require_allowed_currency(env, &currency)?;

        if let Some(fee_bps) = origination_fee_bps {
            if fee_bps > crate::init::MAX_FEE_BPS {
                return Err(QuickLendXError::InvalidFeeBasisPoints);
            }
        }

        if let Some(penalty_bps) = late_payment_penalty_bps {
            if penalty_bps > 5000 {
                return Err(QuickLendXError::InvalidFeeBasisPoints);
            }
        }

        // Early-payment discount uses the same legal ceiling as penalty bps:
        // 0–5000 bps (0–50%). Anything above can never represent a real-world
        // discount and would only show up from a misconfigured business or a
        // hostile caller probing for overflow / rounding abuse. Reject loudly.
        if let Some(discount_bps) = early_payment_discount_bps {
            if discount_bps > 5000 {
                return Err(QuickLendXError::InvalidFeeBasisPoints);
            }
        }

        let mut normalized_tags = Vec::new(env);
        for tag in tags.iter() {
            let normalized = normalize_tag(env, &tag)?;
            let mut exists = false;
            for existing in normalized_tags.iter() {
                if existing == normalized {
                    exists = true;
                    break;
                }
            }
            if !exists {
                if normalized_tags.len() >= MAX_INVOICE_TAGS {
                    return Err(QuickLendXError::TagLimitExceeded);
                }
                normalized_tags.push_back(normalized);
            }
        }

        Ok(Self {
            id: Self::allocate_id(env),
            business,
            amount,
            currency,
            due_date,
            status: InvoiceStatus::Pending,
            created_at: env.ledger().timestamp(),
            description,
            metadata_customer_name: None,
            metadata_customer_address: None,
            metadata_tax_id: None,
            metadata_notes: None,
            metadata_line_items: Vec::new(env),
            category,
            tags: normalized_tags,
            funded_amount: 0,
            funded_at: None,
            investor: None,
            settled_at: None,
            average_rating: None,
            total_ratings: 0,
            ratings: Vec::new(env),
            dispute_status: DisputeStatus::None,
            dispute: Self::empty_dispute(env),
            total_paid: 0,
            payment_history: Vec::new(env),
            origination_fee_bps,
            late_payment_penalty_bps,
            early_payment_discount_bps,
            debtor: None,
            debtor_acknowledged_at: None,
            debtor_ack_hash: None,
        })
    }

    /// Returns `true` when the nominated debtor has acknowledged the current terms.
    pub fn is_debtor_acknowledged(&self) -> bool {
        self.debtor.is_some()
            && self.debtor_acknowledged_at.is_some()
            && self.debtor_ack_hash.is_some()
    }

    /// Clear any debtor acknowledgement while preserving the nomination.
    pub fn clear_debtor_acknowledgement(&mut self) {
        self.debtor_acknowledged_at = None;
        self.debtor_ack_hash = None;
    }

    fn allocate_id(env: &Env) -> BytesN<32> {
        loop {
            let counter = InvoiceStorage::next_count(env) as u32 - 1;
            let mut bytes = [0u8; 32];
            bytes[0..8].copy_from_slice(&env.ledger().timestamp().to_be_bytes());
            bytes[8..12].copy_from_slice(&env.ledger().sequence().to_be_bytes());
            bytes[12..16].copy_from_slice(&counter.to_be_bytes());
            let invoice_id = BytesN::from_array(env, &bytes);
            if !env
                .storage()
                .persistent()
                .has(&DataKey::Invoice(invoice_id.clone()))
            {
                return invoice_id;
            }
        }
    }

    fn empty_dispute(env: &Env) -> Dispute {
        Dispute {
            created_by: zero_address(env),
            created_at: 0,
            reason: String::from_str(env, ""),
            evidence: String::from_str(env, ""),
            resolution: String::from_str(env, ""),
            resolved_by: zero_address(env),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(env),
        }
    }

    pub fn is_available_for_funding(&self) -> bool {
        self.status == InvoiceStatus::Verified
            && self.funded_amount == 0
            && self.funded_at.is_none()
            && self.investor.is_none()
    }

    pub fn verify(&mut self, _env: &Env, _actor: Address) {
        self.status = InvoiceStatus::Verified;
    }

    pub fn mark_as_funded(&mut self, _env: &Env, investor: Address, amount: i128, timestamp: u64) {
        self.status = InvoiceStatus::Funded;
        self.funded_amount = amount;
        self.funded_at = Some(timestamp);
        self.investor = Some(investor);
    }

    pub fn mark_as_paid(&mut self, _env: &Env, _actor: Address, timestamp: u64) {
        self.status = InvoiceStatus::Paid;
        self.total_paid = self.amount;
        self.settled_at = Some(timestamp);
    }

    pub fn mark_as_defaulted(&mut self) {
        self.status = InvoiceStatus::Defaulted;
    }

    pub fn mark_as_refunded(&mut self, env: &Env, _actor: Address) {
        self.status = InvoiceStatus::Refunded;
        self.funded_amount = 0;
        self.funded_at = None;
        self.investor = None;
        self.total_paid = 0;
        self.payment_history = Vec::new(env);
    }

    pub fn get_tags(&self) -> Vec<String> {
        self.tags.clone()
    }

    pub fn has_tag(&self, tag: String) -> bool {
        for existing in self.tags.iter() {
            if eq_trimmed_lower_ascii(&tag, &existing) {
                return true;
            }
        }
        false
    }

    pub fn is_overdue(&self, current_timestamp: u64) -> bool {
        current_timestamp > self.due_date
    }

    pub fn check_and_handle_expiration(
        &self,
        env: &Env,
        grace_period: u64,
    ) -> Result<bool, QuickLendXError> {
        if env.ledger().timestamp() <= self.checked_grace_deadline(grace_period)? {
            return Ok(false);
        }
        if self.status == InvoiceStatus::Funded {
            crate::defaults::handle_default(env, &self.id)?;
            return Ok(true);
        }
        Ok(self.is_overdue(env.ledger().timestamp()))
    }

    pub fn metadata(&self) -> Option<InvoiceMetadata> {
        if let (Some(customer_name), Some(customer_address), Some(tax_id), Some(notes)) = (
            self.metadata_customer_name.clone(),
            self.metadata_customer_address.clone(),
            self.metadata_tax_id.clone(),
            self.metadata_notes.clone(),
        ) {
            Some(InvoiceMetadata {
                customer_name,
                customer_address,
                tax_id,
                line_items: self.metadata_line_items.clone(),
                notes,
            })
        } else {
            None
        }
    }

    pub fn set_metadata(
        &mut self,
        env: &Env,
        metadata: Option<InvoiceMetadata>,
    ) -> Result<(), QuickLendXError> {
        match metadata {
            Some(metadata) => {
                crate::verification::validate_invoice_metadata(&metadata, self.amount)?;
                self.metadata_customer_name = Some(metadata.customer_name);
                self.metadata_customer_address = Some(metadata.customer_address);
                self.metadata_tax_id = Some(metadata.tax_id);
                self.metadata_notes = Some(metadata.notes);
                self.metadata_line_items = metadata.line_items;
            }
            None => {
                self.metadata_customer_name = None;
                self.metadata_customer_address = None;
                self.metadata_tax_id = None;
                self.metadata_notes = None;
                self.metadata_line_items = Vec::new(env);
            }
        }
        Ok(())
    }

    pub fn update_metadata(
        &mut self,
        env: &Env,
        caller: &Address,
        metadata: InvoiceMetadata,
    ) -> Result<(), QuickLendXError> {
        require_matching_business_invoice_ownership(env, caller, self)?;
        caller.require_auth();
        self.set_metadata(env, Some(metadata))
    }

    pub fn clear_metadata(&mut self, env: &Env, caller: &Address) -> Result<(), QuickLendXError> {
        require_matching_business_invoice_ownership(env, caller, self)?;
        caller.require_auth();
        self.set_metadata(env, None)
    }

    pub fn cancel(&mut self, env: &Env, actor: Address) -> Result<(), QuickLendXError> {
        require_matching_business_invoice_ownership(env, &actor, self)?;
        match self.status {
            InvoiceStatus::Pending | InvoiceStatus::Verified => {}
            _ => return Err(QuickLendXError::InvalidStatus),
        }
        self.status = InvoiceStatus::Cancelled;
        Ok(())
    }

    pub fn update_category(&mut self, category: InvoiceCategory) {
        self.category = category;
    }

    /// Append a normalized tag to this invoice.
    ///
    /// Duplicate tags (after normalization) are silently ignored.
    /// Returns `TagLimitExceeded` when the tag vector is already at capacity
    /// (`MAX_INVOICE_TAGS`), ensuring the vector never exceeds its declared bound.
    pub fn add_tag(&mut self, env: &Env, tag: String) -> Result<(), QuickLendXError> {
        let normalized = normalize_tag(env, &tag)?;
        if !self.has_tag(normalized.clone()) {
            if self.tags.len() >= MAX_INVOICE_TAGS {
                return Err(QuickLendXError::TagLimitExceeded);
            }
            self.tags.push_back(normalized);
        }
        Ok(())
    }

    pub fn remove_tag(&mut self, tag: String) -> Result<(), QuickLendXError> {
        let mut idx = 0u32;
        while idx < self.tags.len() {
            let existing = self
                .tags
                .get(idx)
                .unwrap_or_else(|| panic!("tag index out of bounds"));
            if eq_trimmed_lower_ascii(&tag, &existing) {
                self.tags.remove(idx);
            } else {
                idx += 1;
            }
        }
        Ok(())
    }

    /// Append an investor rating to this invoice.
    ///
    /// Ratings are restricted to the invoice's funded investor and must be
    /// authorized by that investor's signature. This closes the sybil path where
    /// arbitrary third parties can pin a business's average rating down to an
    /// artificially low score.
    pub fn add_rating(
        &mut self,
        rating: u32,
        feedback: String,
        rater: Address,
        rated_at: u64,
    ) -> Result<(), QuickLendXError> {
        check_string_length(&feedback, MAX_FEEDBACK_LENGTH)?;
        if rating == 0 || rating > 5 {
            return Err(QuickLendXError::InvalidRating);
        }
        if self.status != InvoiceStatus::Funded && self.status != InvoiceStatus::Paid {
            return Err(QuickLendXError::NotFunded);
        }
        if self.investor != Some(rater.clone()) {
            return Err(QuickLendXError::NotRater);
        }
        if self.ratings.len() >= MAX_RATINGS_PER_INVOICE {
            return Err(QuickLendXError::OperationNotAllowed);
        }
        for existing in self.ratings.iter() {
            if existing.rater == rater {
                return Err(QuickLendXError::AlreadyRated);
            }
        }
        self.ratings.push_back(InvoiceRating {
            score: rating,
            comment: feedback,
            rater,
            timestamp: rated_at,
        });
        self.total_ratings = self.ratings.len();
        self.average_rating = Some(self.compute_average_rating());
        Ok(())
    }

    pub fn rate_invoice(
        env: &Env,
        invoice_id: &BytesN<32>,
        rater: Address,
        rating: u32,
        feedback: String,
    ) -> Result<(), QuickLendXError> {
        rater.require_auth();
        let mut invoice =
            InvoiceStorage::get_invoice(env, invoice_id).ok_or(QuickLendXError::InvoiceNotFound)?;
        invoice.add_rating(rating, feedback, rater, env.ledger().timestamp())?;
        InvoiceStorage::update_invoice(env, &invoice);
        Ok(())
    }

    /// Admin override of the invoice's computed average rating.
    ///
    /// A one-off manual correction (e.g. for a fraudulent or erroneous rating
    /// discovered off-chain). Callers are responsible for authorization and
    /// for recording the mandatory audit reason; this method only validates
    /// and applies the new score.
    ///
    /// Note: a subsequent [`Self::add_rating`] call recomputes `average_rating`
    /// purely from the underlying `ratings` vector, which silently replaces
    /// this override — it is a one-off correction, not a persistent pin.
    pub fn override_rating(&mut self, new_rating: u32) -> Result<(), QuickLendXError> {
        if new_rating == 0 || new_rating > 5 {
            return Err(QuickLendXError::InvalidRating);
        }
        self.average_rating = Some(new_rating);
        Ok(())
    }

    pub fn get_highest_rating(&self) -> Option<u32> {
        let mut highest: Option<u32> = None;
        for entry in self.ratings.iter() {
            highest = Some(highest.map_or(entry.score, |v| v.max(entry.score)));
        }
        highest
    }

    pub fn get_lowest_rating(&self) -> Option<u32> {
        let mut lowest: Option<u32> = None;
        for entry in self.ratings.iter() {
            lowest = Some(lowest.map_or(entry.score, |v| v.min(entry.score)));
        }
        lowest
    }

    pub fn grace_deadline(&self, grace_period: u64) -> u64 {
        self.due_date.saturating_add(grace_period)
    }

    /// Derive the deadline used by default/finality decisions.
    ///
    /// Saturating arithmetic is useful for legacy read-only callers, but it
    /// would turn an invalid timestamp configuration into a silently extended
    /// default window. Runtime transitions must use this checked variant so
    /// malformed or overflowed deadlines fail closed.
    pub fn checked_grace_deadline(&self, grace_period: u64) -> Result<u64, QuickLendXError> {
        self.due_date
            .checked_add(grace_period)
            .ok_or(QuickLendXError::InvalidTimestamp)
    }

    fn compute_average_rating(&self) -> u32 {
        if self.ratings.is_empty() {
            return 0;
        }
        let mut total = 0u32;
        for entry in self.ratings.iter() {
            total = total.saturating_add(entry.score);
        }
        total / self.ratings.len()
    }
}

pub fn require_matching_business_invoice_ownership(
    _env: &Env,
    business: &Address,
    invoice: &Invoice,
) -> Result<(), QuickLendXError> {
    if invoice.business != *business {
        return Err(QuickLendXError::Unauthorized);
    }
    Ok(())
}

fn eq_trimmed_lower_ascii(lhs: &String, rhs: &String) -> bool {
    const MAX_TAG_BYTES: usize = 50;

    let lhs_len = lhs.len() as usize;
    let rhs_len = rhs.len() as usize;
    if lhs_len > MAX_TAG_BYTES || rhs_len > MAX_TAG_BYTES {
        return false;
    }

    let mut lhs_buf = [0u8; MAX_TAG_BYTES];
    let mut rhs_buf = [0u8; MAX_TAG_BYTES];
    lhs.copy_into_slice(&mut lhs_buf[..lhs_len]);
    rhs.copy_into_slice(&mut rhs_buf[..rhs_len]);

    let mut lhs_start = 0usize;
    let mut lhs_end = lhs_len;
    while lhs_start < lhs_len && lhs_buf[lhs_start].is_ascii_whitespace() {
        lhs_start += 1;
    }
    while lhs_end > lhs_start && lhs_buf[lhs_end - 1].is_ascii_whitespace() {
        lhs_end -= 1;
    }

    if lhs_end - lhs_start != rhs_len {
        return false;
    }

    for idx in 0..rhs_len {
        if !lhs_buf[lhs_start + idx].eq_ignore_ascii_case(&rhs_buf[idx]) {
            return false;
        }
    }
    true
}

fn zero_address(env: &Env) -> Address {
    Address::from_str(
        env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    )
}
