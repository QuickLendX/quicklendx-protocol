//! Investor-provided revolving credit lines.
//!
//! An investor can pre-approve a facility for a specific business with a
//! currency, limit, rate (bps), maximum invoice tenor and expiry. The business
//! may then fund Verified invoices from the facility without placing bids. The
//! draw uses the same escrow creation, origination-fee handling and investment
//! accounting as an accepted bid, while the facility tracks outstanding drawn
//! principal until the invoice settles.

use crate::currency::CurrencyWhitelist;
use crate::errors::QuickLendXError;
use crate::pagination::{
    calculate_safe_bounds, cap_query_limit, decode_soroban_cursor, encode_soroban_cursor,
    pagination_metadata, Cursor,
};
use crate::storage::{persistent_get, persistent_set};
use crate::verification::{
    require_investor_not_frozen, require_investor_not_pending, validate_investor_investment,
};
use soroban_sdk::{
    contractevent, contracttype, symbol_short, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

const MAX_RATE_BPS: u32 = 10_000;
const CREDIT_LINE_COUNTER_KEY: Symbol = symbol_short!("cl_cnt");
const ALL_CREDIT_LINES_KEY: Symbol = symbol_short!("cl_all");

/// Lifecycle state of a credit line facility.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CreditLineStatus {
    /// The business may draw on the facility.
    Open,
    /// Draws are paused, but existing draws remain outstanding.
    Frozen,
    /// The facility is permanently closed for new draws.
    Closed,
}

/// Investor-funded revolving credit facility for a single business.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditLine {
    /// Unique 32-byte facility identifier.
    pub line_id: BytesN<32>,
    /// Investor providing the funding capacity.
    pub investor: Address,
    /// Business permitted to draw on the facility.
    pub business: Address,
    /// Token contract address the facility funds in.
    pub currency: Address,
    /// Maximum aggregate outstanding principal.
    pub limit: i128,
    /// Outstanding drawn principal not yet settled.
    pub outstanding: i128,
    /// Facility return rate in basis points.
    pub rate_bps: u32,
    /// Maximum invoice tenor (`due_date - now`) accepted at draw time.
    pub max_tenor_secs: u64,
    /// Unix timestamp after which draws are rejected.
    pub expires_at: u64,
    /// Current facility status.
    pub status: CreditLineStatus,
    /// Unix timestamp when the facility was opened.
    pub created_at: u64,
}

impl CreditLine {
    /// Remaining capacity available for new draws.
    pub fn available_limit(&self) -> i128 {
        self.limit.saturating_sub(self.outstanding)
    }
}

/// One opaque-cursor page of credit line facilities.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CursorCreditLinesPage {
    pub items: Vec<CreditLine>,
    pub total_count: u32,
    pub has_more: bool,
    pub next_cursor: Option<String>,
}

/// Durable record linking a funded invoice to the facility that drew on it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditLineDraw {
    pub line_id: BytesN<32>,
    pub invoice_id: BytesN<32>,
    pub investor: Address,
    pub business: Address,
    pub amount: i128,
    pub rate_bps: u32,
    pub drawn_at: u64,
}

#[derive(Debug, PartialEq)]
#[contractevent]
pub struct CreditLineOpened {
    pub line_id: BytesN<32>,
    pub investor: Address,
    pub business: Address,
    pub currency: Address,
    pub limit: i128,
    pub rate_bps: u32,
    pub max_tenor_secs: u64,
    pub expires_at: u64,
    pub timestamp: u64,
}

#[derive(Debug, PartialEq)]
#[contractevent]
pub struct CreditLineDrawn {
    pub line_id: BytesN<32>,
    pub invoice_id: BytesN<32>,
    pub investor: Address,
    pub business: Address,
    pub amount: i128,
    pub rate_bps: u32,
    pub outstanding: i128,
    pub timestamp: u64,
}

#[derive(Debug, PartialEq)]
#[contractevent]
pub struct CreditLineFrozen {
    pub line_id: BytesN<32>,
    pub investor: Address,
    pub timestamp: u64,
}

#[derive(Debug, PartialEq)]
#[contractevent]
pub struct CreditLineClosed {
    pub line_id: BytesN<32>,
    pub investor: Address,
    pub timestamp: u64,
}

#[derive(Debug, PartialEq)]
#[contractevent]
pub struct CreditLineRepaid {
    pub line_id: BytesN<32>,
    pub invoice_id: BytesN<32>,
    pub amount: i128,
    pub outstanding: i128,
    pub timestamp: u64,
}

fn line_key(line_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("cl_line"), line_id.clone())
}

fn draw_key(invoice_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("cl_draw"), invoice_id.clone())
}

fn business_index_key(business: &Address) -> (Symbol, Address) {
    (symbol_short!("cl_biz"), business.clone())
}

fn investor_index_key(investor: &Address) -> (Symbol, Address) {
    (symbol_short!("cl_inv"), investor.clone())
}

fn get_credit_line_optional(env: &Env, line_id: &BytesN<32>) -> Option<CreditLine> {
    persistent_get(env, &line_key(line_id))
}

fn store_credit_line(env: &Env, line: &CreditLine) {
    persistent_set(env, &line_key(&line.line_id), line);
}

fn get_line_ids(env: &Env, key: &(Symbol, Address)) -> Vec<BytesN<32>> {
    persistent_get::<_, Vec<BytesN<32>>>(env, key).unwrap_or_else(|| Vec::new(env))
}

fn append_line_id(env: &Env, key: &(Symbol, Address), line_id: &BytesN<32>) {
    let mut ids = get_line_ids(env, key);
    if !ids.contains(line_id) {
        ids.push_back(line_id.clone());
        persistent_set(env, key, &ids);
    }
}

fn generate_unique_line_id(env: &Env) -> BytesN<32> {
    let timestamp = env.ledger().timestamp();
    let counter: u64 = env
        .storage()
        .instance()
        .get(&CREDIT_LINE_COUNTER_KEY)
        .unwrap_or(0);
    let next_counter = counter.saturating_add(1);
    env.storage()
        .instance()
        .set(&CREDIT_LINE_COUNTER_KEY, &next_counter);

    let mut id_bytes = [0u8; 32];
    id_bytes[0] = 0x43; // 'C'
    id_bytes[1] = 0x4C; // 'L'
    id_bytes[2..10].copy_from_slice(&timestamp.to_be_bytes());
    id_bytes[10..18].copy_from_slice(&next_counter.to_be_bytes());
    let mix = timestamp
        .saturating_add(next_counter)
        .saturating_add(0x434C);
    for byte in id_bytes.iter_mut().skip(18) {
        *byte = (mix % 256) as u8;
    }
    BytesN::from_array(env, &id_bytes)
}

/// Open a revolving credit line facility for `business`.
///
/// Requires authorization from `investor`. Validates the limit, rate, tenor,
/// expiry and currency whitelist before persisting the facility.
pub fn open_credit_line(
    env: &Env,
    investor: Address,
    business: Address,
    currency: Address,
    limit: i128,
    rate_bps: u32,
    max_tenor_secs: u64,
    expires_at: u64,
) -> Result<BytesN<32>, QuickLendXError> {
    investor.require_auth();

    if limit <= 0 || limit > crate::protocol_limits::MAX_INVOICE_AMOUNT {
        return Err(QuickLendXError::InvalidAmount);
    }
    if rate_bps > MAX_RATE_BPS {
        return Err(QuickLendXError::InvalidFeeBasisPoints);
    }
    if max_tenor_secs == 0 {
        return Err(QuickLendXError::InvalidTimestamp);
    }
    let now = env.ledger().timestamp();
    if expires_at <= now {
        return Err(QuickLendXError::InvalidTimestamp);
    }
    CurrencyWhitelist::require_allowed_currency(env, &currency)?;

    let line_id = generate_unique_line_id(env);
    let line = CreditLine {
        line_id: line_id.clone(),
        investor: investor.clone(),
        business: business.clone(),
        currency,
        limit,
        outstanding: 0,
        rate_bps,
        max_tenor_secs,
        expires_at,
        status: CreditLineStatus::Open,
        created_at: now,
    };
    store_credit_line(env, &line);

    append_line_id(env, &business_index_key(&business), &line_id);
    append_line_id(env, &investor_index_key(&investor), &line_id);
    let mut all_ids: Vec<BytesN<32>> =
        persistent_get(env, &ALL_CREDIT_LINES_KEY).unwrap_or_else(|| Vec::new(env));
    if !all_ids.contains(&line_id) {
        all_ids.push_back(line_id.clone());
        persistent_set(env, &ALL_CREDIT_LINES_KEY, &all_ids);
    }

    CreditLineOpened {
        line_id: line_id.clone(),
        investor,
        business,
        currency: line.currency.clone(),
        limit,
        rate_bps,
        max_tenor_secs,
        expires_at,
        timestamp: now,
    }
    .publish(env);

    Ok(line_id)
}

/// Draw on a credit line to fund a Verified invoice without any bid.
///
/// Authorization comes from the invoice's business. The invoice must belong to
/// the facility business, use the facility currency, be within the facility's
/// tenor/expiry/limit, and the investor must still be KYC-verified and unfrozen.
pub fn draw_credit_line(
    env: &Env,
    line_id: &BytesN<32>,
    invoice_id: &BytesN<32>,
) -> Result<BytesN<32>, QuickLendXError> {
    let mut line =
        get_credit_line_optional(env, line_id).ok_or(QuickLendXError::StorageKeyNotFound)?;

    let now = env.ledger().timestamp();
    if line.status != CreditLineStatus::Open {
        return Err(QuickLendXError::OperationNotAllowed);
    }
    if now >= line.expires_at {
        return Err(QuickLendXError::OperationNotAllowed);
    }

    if persistent_get::<_, CreditLineDraw>(env, &draw_key(invoice_id)).is_some() {
        return Err(QuickLendXError::InvalidStatus);
    }

    let mut invoice = crate::escrow::load_fundable_invoice(env, invoice_id)?;

    if invoice.business != line.business {
        return Err(QuickLendXError::Unauthorized);
    }
    if invoice.currency != line.currency {
        return Err(QuickLendXError::InvalidCurrency);
    }
    CurrencyWhitelist::require_allowed_currency(env, &invoice.currency)?;

    let tenor = invoice
        .due_date
        .checked_sub(now)
        .ok_or(QuickLendXError::OperationNotAllowed)?;
    if tenor > line.max_tenor_secs {
        return Err(QuickLendXError::OperationNotAllowed);
    }

    // Investor KYC/freeze state is re-checked at draw time, mirroring bid acceptance.
    require_investor_not_frozen(env, &line.investor)?;
    require_investor_not_pending(env, &line.investor)?;
    validate_investor_investment(env, &line.investor, 0)?;

    let draw_amount = invoice.amount;
    let available = line
        .limit
        .checked_sub(line.outstanding)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    if draw_amount <= 0 || draw_amount > available {
        return Err(QuickLendXError::InvalidAmount);
    }

    let (escrow_id, _escrow_amount) =
        crate::escrow::fund_invoice_state(env, &mut invoice, &line.investor, draw_amount, None)?;

    line.outstanding = line
        .outstanding
        .checked_add(draw_amount)
        .ok_or(QuickLendXError::ArithmeticOverflow)?;
    store_credit_line(env, &line);

    let draw = CreditLineDraw {
        line_id: line_id.clone(),
        invoice_id: invoice_id.clone(),
        investor: line.investor.clone(),
        business: line.business.clone(),
        amount: draw_amount,
        rate_bps: line.rate_bps,
        drawn_at: now,
    };
    persistent_set(env, &draw_key(invoice_id), &draw);

    CreditLineDrawn {
        line_id: line_id.clone(),
        invoice_id: invoice_id.clone(),
        investor: line.investor.clone(),
        business: line.business.clone(),
        amount: draw_amount,
        rate_bps: line.rate_bps,
        outstanding: line.outstanding,
        timestamp: now,
    }
    .publish(env);

    Ok(escrow_id)
}

/// Freeze a facility so no new draws are accepted. Existing draws are unaffected.
pub fn freeze_credit_line(env: &Env, line_id: &BytesN<32>) -> Result<(), QuickLendXError> {
    let mut line =
        get_credit_line_optional(env, line_id).ok_or(QuickLendXError::StorageKeyNotFound)?;
    line.investor.require_auth();

    if line.status == CreditLineStatus::Closed {
        return Err(QuickLendXError::InvalidStatus);
    }
    if line.status == CreditLineStatus::Frozen {
        return Ok(());
    }

    line.status = CreditLineStatus::Frozen;
    store_credit_line(env, &line);

    CreditLineFrozen {
        line_id: line_id.clone(),
        investor: line.investor,
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);

    Ok(())
}

/// Permanently close a facility. Existing draws remain valid and still
/// restore capacity when settled.
pub fn close_credit_line(env: &Env, line_id: &BytesN<32>) -> Result<(), QuickLendXError> {
    let mut line =
        get_credit_line_optional(env, line_id).ok_or(QuickLendXError::StorageKeyNotFound)?;
    line.investor.require_auth();

    if line.status == CreditLineStatus::Closed {
        return Ok(());
    }

    line.status = CreditLineStatus::Closed;
    store_credit_line(env, &line);

    CreditLineClosed {
        line_id: line_id.clone(),
        investor: line.investor,
        timestamp: env.ledger().timestamp(),
    }
    .publish(env);

    Ok(())
}

/// Look up a credit line by id.
pub fn get_credit_line(env: &Env, line_id: &BytesN<32>) -> Result<CreditLine, QuickLendXError> {
    get_credit_line_optional(env, line_id).ok_or(QuickLendXError::StorageKeyNotFound)
}

fn paged_credit_lines(
    env: &Env,
    ids: Vec<BytesN<32>>,
    cursor: Option<String>,
    limit: u32,
) -> Result<CursorCreditLinesPage, QuickLendXError> {
    let total_count = ids.len();

    let mut snapshot = Bytes::new(env);
    for id in ids.iter() {
        snapshot.append(&id.clone().into());
    }
    let digest = env.crypto().sha256(&snapshot).to_array();
    let generation = u64::from_be_bytes([
        digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6], digest[7],
    ]);

    let offset = match cursor {
        Some(raw) => {
            let decoded = decode_soroban_cursor(&raw)?;
            decoded.require_stable(generation)?;
            decoded.offset
        }
        None => 0,
    };

    let (start, end) = calculate_safe_bounds(offset, limit, total_count);
    let mut items = Vec::new(env);
    let mut idx = start;
    while idx < end {
        if let Some(id) = ids.get(idx) {
            if let Some(line) = get_credit_line_optional(env, &id) {
                items.push_back(line);
            }
        }
        idx = idx.saturating_add(1);
    }

    let (_, has_more) = pagination_metadata(offset, limit, total_count);
    let capped_limit = cap_query_limit(limit);
    let next_cursor = if has_more {
        Some(encode_soroban_cursor(
            env,
            Cursor::new(start.saturating_add(capped_limit), generation),
        ))
    } else {
        None
    };

    Ok(CursorCreditLinesPage {
        items,
        total_count,
        has_more,
        next_cursor,
    })
}

/// Return a cursor-paged list of facilities for `business`.
pub fn get_credit_lines_for_business(
    env: &Env,
    business: &Address,
    cursor: Option<String>,
    limit: u32,
) -> Result<CursorCreditLinesPage, QuickLendXError> {
    let ids = get_line_ids(env, &business_index_key(business));
    paged_credit_lines(env, ids, cursor, limit)
}

/// Return a cursor-paged list of facilities for `investor`.
pub fn get_credit_lines_for_investor(
    env: &Env,
    investor: &Address,
    cursor: Option<String>,
    limit: u32,
) -> Result<CursorCreditLinesPage, QuickLendXError> {
    let ids = get_line_ids(env, &investor_index_key(investor));
    paged_credit_lines(env, ids, cursor, limit)
}

/// Restore facility capacity when a drawn invoice settles.
///
/// Called from settlement finalization. Defaults deliberately do not call this,
/// keeping the drawn amount locked on default. No-op for non-credit-line invoices.
pub fn release_line_on_settlement(
    env: &Env,
    invoice_id: &BytesN<32>,
) -> Result<(), QuickLendXError> {
    let key = draw_key(invoice_id);
    let Some(draw) = persistent_get::<_, CreditLineDraw>(env, &key) else {
        return Ok(());
    };

    if let Some(mut line) = get_credit_line_optional(env, &draw.line_id) {
        line.outstanding = line
            .outstanding
            .checked_sub(draw.amount)
            .ok_or(QuickLendXError::ArithmeticOverflow)?;
        store_credit_line(env, &line);

        CreditLineRepaid {
            line_id: line.line_id.clone(),
            invoice_id: invoice_id.clone(),
            amount: draw.amount,
            outstanding: line.outstanding,
            timestamp: env.ledger().timestamp(),
        }
        .publish(env);
    }

    env.storage().persistent().remove(&key);
    Ok(())
}

/// All facility ids, used by protocol invariants.
pub(crate) fn get_all_credit_line_ids(env: &Env) -> Vec<BytesN<32>> {
    persistent_get(env, &ALL_CREDIT_LINES_KEY).unwrap_or_else(|| Vec::new(env))
}

/// Sum of outstanding drawn principal across all facilities.
pub(crate) fn total_credit_line_outstanding(env: &Env) -> Result<i128, QuickLendXError> {
    let mut total: i128 = 0;
    for id in get_all_credit_line_ids(env).iter() {
        if let Some(line) = get_credit_line_optional(env, &id) {
            total = total
                .checked_add(line.outstanding)
                .ok_or(QuickLendXError::ArithmeticOverflow)?;
        }
    }
    Ok(total)
}
