//! Fee management module for the QuickLendX protocol.
//!
//! Handles platform fee configuration, revenue tracking, volume-tier discounts,
//! and treasury routing for all fee types supported by the protocol.
use crate::audit::{log_config_change, write_i128_to_buf, write_u64_to_buf, AuditOperation};
use crate::errors::QuickLendXError;
use crate::events;
use crate::profits::BPS_DENOMINATOR;
use crate::types::PlatformFeeConfig;
use soroban_sdk::{
    contracttype, symbol_short, vec, Address, BytesN, Env, Map, String, Symbol, Vec,
};

// Constants
const MAX_FEE_BPS: u32 = 1000; // 10% hard cap for all fees
                               // Legacy fee constants remain in the public module API.
#[allow(dead_code)]
const MIN_FEE_BPS: u32 = 0;
const DEFAULT_PLATFORM_FEE_BPS: u32 = 200; // 2%
const MAX_PLATFORM_FEE_BPS: u32 = 1000; // 10%
const ROTATION_TTL_SECONDS: u64 = 604_800; // 7 days
/// Minimum delay before a pending rotation can be confirmed (1 day).
/// Prevents same-block finalisation and gives the admin a window to cancel.
pub const MIN_ROTATION_DELAY_SECONDS: u64 = 86_400; // 1 day
const EARLY_PLATFORM_DISCOUNT_BPS: i128 = 1_000; // 10%
const LATE_FEE_SURCHARGE_BPS: i128 = 2_000; // 20%
/// Maximum late-payment penalty basis points allowed (50% = 5,000 bps).
pub const MAX_LATE_PAYMENT_PENALTY_BPS: u32 = 5_000;

// Storage keys
const FEE_CONFIG_KEY: Symbol = symbol_short!("fee_cfg");
const REVENUE_KEY: Symbol = symbol_short!("revenue");
const VOLUME_KEY: Symbol = symbol_short!("volume");
const ORIGINATION_HOLD_KEY: Symbol = symbol_short!("orig_hold");
// Legacy fee constants remain in the public module API.
#[allow(dead_code)]
const TREASURY_CONFIG_KEY: Symbol = symbol_short!("treasury");
const PLATFORM_FEE_KEY: Symbol = symbol_short!("plt_fee");
const ROTATION_KEY: Symbol = symbol_short!("rotate");
/// Guard key: set to `true` once `initialize` completes to prevent re-initialization.
const FEES_INIT_KEY: Symbol = symbol_short!("fee_init");

/// Fee types supported by the platform
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FeeType {
    Platform,
    Processing,
    Verification,
    EarlyPayment,
    LatePayment,
    Origination,
}

/// Volume tier for discounted fees
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VolumeTier {
    Standard,
    Silver,
    Gold,
    Platinum,
}

/// Fee structure configuration
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct FeeStructure {
    pub fee_type: FeeType,
    pub base_fee_bps: u32,
    pub min_fee: i128,
    pub max_fee: i128,
    pub is_active: bool,
    pub updated_at: u64,
    pub updated_by: Address,
}

/// User volume data
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct UserVolumeData {
    pub user: Address,
    pub total_volume: i128,
    pub transaction_count: u32,
    pub current_tier: VolumeTier,
    pub last_updated: u64,
}

/// Treasury configuration for platform fees
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct TreasuryConfig {
    pub treasury_address: Address,
    pub is_active: bool,
    pub updated_at: u64,
    pub updated_by: Address,
}

/// Revenue configuration
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct RevenueConfig {
    pub treasury_address: Address,
    pub treasury_share_bps: u32,
    pub developer_share_bps: u32,
    pub platform_share_bps: u32,
    pub auto_distribution: bool,
    pub min_distribution_amount: i128,
}

/// Pending two-step treasury/fee-recipient rotation request.
///
/// Admin initiates the rotation; the new address must confirm by calling
/// `confirm_treasury_rotation`, proving ownership before the deadline.
/// This prevents accidental misrouting to addresses the team does not control.
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct RecipientRotationRequest {
    pub new_address: Address,
    pub initiated_by: Address,
    pub initiated_at: u64,
    pub confirmation_deadline: u64,
}

/// Revenue tracking
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct RevenueData {
    pub period: u64,
    pub total_collected: i128,
    pub fees_by_type: Map<FeeType, i128>,
    pub total_distributed: i128,
    pub pending_distribution: i128,
    pub transaction_count: u32,
}

/// Fee analytics
#[contracttype]
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub struct FeeAnalytics {
    pub period: u64,
    pub total_fees: i128,
    pub average_fee_rate: i128,
    pub total_transactions: u32,
    pub fee_efficiency_score: u32,
}

// ─── Audit serialization helpers ─────────────────────────────────────────────

fn fmt_fee_structure(
    env: &Env,
    base_fee_bps: u32,
    min_fee: i128,
    max_fee: i128,
    is_active: bool,
) -> String {
    // "bps:{u32};min:{i128};max:{i128};active:{bool}" — max ~109 chars
    let mut buf = [0u8; 120];
    let mut pos = 0usize;
    let p = b"bps:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_u64_to_buf(&mut buf[pos..], base_fee_bps as u64);
    let p = b";min:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_i128_to_buf(&mut buf[pos..], min_fee);
    let p = b";max:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_i128_to_buf(&mut buf[pos..], max_fee);
    let p: &[u8] = if is_active {
        b";active:true"
    } else {
        b";active:false"
    };
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    String::from_str(
        env,
        core::str::from_utf8(&buf[..pos]).unwrap_or("fee_struct"),
    )
}

fn fmt_rev_dist(env: &Env, treasury_bps: u32, dev_bps: u32, plt_bps: u32, min_amt: i128) -> String {
    // "t:{u32};d:{u32};p:{u32};min:{i128}" — max ~67 chars
    let mut buf = [0u8; 80];
    let mut pos = 0usize;
    let p = b"t:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_u64_to_buf(&mut buf[pos..], treasury_bps as u64);
    let p = b";d:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_u64_to_buf(&mut buf[pos..], dev_bps as u64);
    let p = b";p:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_u64_to_buf(&mut buf[pos..], plt_bps as u64);
    let p = b";min:";
    buf[pos..pos + p.len()].copy_from_slice(p);
    pos += p.len();
    pos += write_i128_to_buf(&mut buf[pos..], min_amt);
    String::from_str(env, core::str::from_utf8(&buf[..pos]).unwrap_or("rev_dist"))
}

fn fee_type_label(fee_type: &FeeType) -> &'static str {
    match fee_type {
        FeeType::Platform => "Platform",
        FeeType::Processing => "Processing",
        FeeType::Verification => "Verification",
        FeeType::EarlyPayment => "EarlyPayment",
        FeeType::LatePayment => "LatePayment",
        FeeType::Origination => "Origination",
    }
}

pub struct FeeManager;

impl FeeManager {
    fn checked_mul_div(a: i128, b: i128, denom: i128) -> Result<i128, QuickLendXError> {
        a.checked_mul(b)
            .and_then(|v| v.checked_div(denom))
            .ok_or(QuickLendXError::ArithmeticOverflow)
    }

    fn checked_add(a: i128, b: i128) -> Result<i128, QuickLendXError> {
        a.checked_add(b).ok_or(QuickLendXError::ArithmeticOverflow)
    }

    pub fn initialize(env: &Env, admin: &Address) -> Result<(), QuickLendXError> {
        // Explicit admin authorization: the caller must be the designated admin.
        crate::AdminStorage::require_admin_auth(env, admin)?;
        Self::initialize_internal(env, admin)
    }

    pub(crate) fn initialize_internal(env: &Env, admin: &Address) -> Result<(), QuickLendXError> {
        // Guard: reject re-initialization to prevent overwriting live fee config.
        if env.storage().instance().has(&FEES_INIT_KEY) {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        // Initialize default fee structures
        let default_fees = vec![
            env,
            FeeStructure {
                fee_type: FeeType::Platform,
                base_fee_bps: DEFAULT_PLATFORM_FEE_BPS,
                min_fee: 100,
                max_fee: 1_000_000,
                is_active: true,
                updated_at: env.ledger().timestamp(),
                updated_by: admin.clone(),
            },
            FeeStructure {
                fee_type: FeeType::Processing,
                base_fee_bps: 50,
                min_fee: 50,
                max_fee: 500_000,
                is_active: true,
                updated_at: env.ledger().timestamp(),
                updated_by: admin.clone(),
            },
            FeeStructure {
                fee_type: FeeType::Verification,
                base_fee_bps: 100,
                min_fee: 100,
                max_fee: 100_000,
                is_active: true,
                updated_at: env.ledger().timestamp(),
                updated_by: admin.clone(),
            },
        ];
        env.storage().instance().set(&FEE_CONFIG_KEY, &default_fees);

        // Initialize platform fee configuration
        let platform_fee_config = PlatformFeeConfig {
            fee_bps: DEFAULT_PLATFORM_FEE_BPS,
            treasury_address: None,
            updated_at: env.ledger().timestamp(),
            updated_by: admin.clone(),
        };
        env.storage()
            .instance()
            .set(&PLATFORM_FEE_KEY, &platform_fee_config);

        // Mark the fee system as initialized.
        env.storage().instance().set(&FEES_INIT_KEY, &true);

        Ok(())
    }

    /// Configure treasury for platform fee routing
    pub fn configure_treasury(
        env: &Env,
        admin: &Address,
        treasury_address: Address,
    ) -> Result<TreasuryConfig, QuickLendXError> {
        crate::AdminStorage::require_admin_auth(env, admin)?;

        // Reject self-assignment: treasury must not be the contract itself.
        if treasury_address == env.current_contract_address() {
            return Err(QuickLendXError::InvalidAddress);
        }

        // Fetch existing config and reject duplicate treasury address.
        let mut platform_config = Self::get_platform_fee_config(env)?;
        // The first configuration establishes the recipient.  Once a live
        // recipient exists, all replacements must use the delayed rotation
        // flow so no single admin mutation can redirect fees immediately.
        if platform_config.treasury_address.is_some() {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        let treasury_config = TreasuryConfig {
            treasury_address: treasury_address.clone(),
            is_active: true,
            updated_at: env.ledger().timestamp(),
            updated_by: admin.clone(),
        };

        platform_config.treasury_address = Some(treasury_address.clone());
        platform_config.updated_at = env.ledger().timestamp();
        platform_config.updated_by = admin.clone();

        env.storage()
            .instance()
            .set(&PLATFORM_FEE_KEY, &platform_config);

        events::emit_treasury_configured(env, &treasury_address, admin);

        Ok(treasury_config)
    }

    /// Update platform fee basis points
    pub fn update_platform_fee(
        env: &Env,
        admin: &Address,
        fee_bps: u32,
    ) -> Result<(), QuickLendXError> {
        // Only the protocol admin may change the fee. This also proves the
        // caller's signature, so no partial/self-authorization path exists.
        crate::AdminStorage::require_admin_auth(env, admin)?;
        Self::update_platform_fee_internal(env, admin, fee_bps)
    }

    pub(crate) fn update_platform_fee_internal(
        env: &Env,
        admin: &Address,
        fee_bps: u32,
    ) -> Result<(), QuickLendXError> {
        if fee_bps > MAX_PLATFORM_FEE_BPS {
            return Err(QuickLendXError::InvalidFeeBasisPoints);
        }

        let mut config = Self::get_platform_fee_config(env)?;

        if config.fee_bps == fee_bps {
            return Ok(());
        }

        let old_fee_bps = config.fee_bps;
        config.fee_bps = fee_bps;
        config.updated_at = env.ledger().timestamp();
        config.updated_by = admin.clone();

        env.storage().instance().set(&PLATFORM_FEE_KEY, &config);

        events::emit_platform_fee_config_updated(env, old_fee_bps, fee_bps, admin);

        Ok(())
    }

    /// Get platform fee configuration
    pub fn get_platform_fee_config(env: &Env) -> Result<PlatformFeeConfig, QuickLendXError> {
        env.storage()
            .instance()
            .get(&PLATFORM_FEE_KEY)
            .ok_or(QuickLendXError::StorageKeyNotFound)
    }

    /// Calculate platform fee for settlement
    pub fn calculate_platform_fee(
        env: &Env,
        investment_amount: i128,
        payment_amount: i128,
    ) -> Result<(i128, i128), QuickLendXError> {
        let config = Self::get_platform_fee_config(env)?;

        if payment_amount <= investment_amount {
            return Ok((payment_amount, 0));
        }

        let profit = payment_amount.saturating_sub(investment_amount);
        let platform_fee = Self::checked_mul_div(profit, config.fee_bps as i128, BPS_DENOMINATOR)?;
        let investor_return = payment_amount
            .checked_sub(platform_fee)
            .ok_or(QuickLendXError::ArithmeticOverflow)?;

        Ok((investor_return, platform_fee))
    }

    /// Get treasury address if configured
    pub fn get_treasury_address(env: &Env) -> Option<Address> {
        if let Ok(config) = Self::get_platform_fee_config(env) {
            config.treasury_address
        } else {
            None
        }
    }

    pub fn get_fee_schedule(env: &Env) -> Vec<FeeStructure> {
        env.storage()
            .instance()
            .get(&FEE_CONFIG_KEY)
            .unwrap_or_else(|| Vec::new(env))
    }

    pub fn get_fee_structure(
        env: &Env,
        fee_type: &FeeType,
    ) -> Result<FeeStructure, QuickLendXError> {
        let fee_structures: Vec<FeeStructure> = env
            .storage()
            .instance()
            .get(&FEE_CONFIG_KEY)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        for structure in fee_structures.iter() {
            if structure.fee_type == *fee_type {
                return Ok(structure);
            }
        }
        Err(QuickLendXError::StorageKeyNotFound)
    }

    /// Validate min/max fee consistency for a specific fee type.
    ///
    /// # Consistency Rules
    /// 1. **Range Validity**: `min_fee <= max_fee`
    /// 2. **Non-negative Values**: Both `min_fee` and `max_fee` must be >= 0
    /// 3. **Reasonable Bounds**: `max_fee` must not exceed 10x the base fee
    ///    (calculated as `base_fee_bps / 100` to account for BPS unit)
    /// 4. **Minimum Floor**: When base_fee_bps > 0, min_fee should be <= base fee max
    ///
    /// # Security Notes
    /// - Prevents fee structures where max_fee could bypass intended limits
    /// - Ensures min_fee doesn't force all transactions into floor pricing
    /// - Guards against misconfiguration where bounds are inversely related
    ///
    /// # Errors
    /// - `InvalidAmount` if min_fee > max_fee or either is negative
    /// - `InvalidFeeConfiguration` if bounds exceed reasonable thresholds
    pub fn validate_fee_structure_consistency(
        fee_type: &FeeType,
        base_fee_bps: u32,
        min_fee: i128,
        max_fee: i128,
    ) -> Result<(), QuickLendXError> {
        // Rule 1: Non-negative constraint
        if min_fee < 0 {
            return Err(QuickLendXError::InvalidAmount);
        }
        if max_fee < 0 {
            return Err(QuickLendXError::InvalidAmount);
        }

        // Rule 2: Range ordering constraint
        if max_fee < min_fee {
            return Err(QuickLendXError::InvalidAmount);
        }

        // Rule 3: Sanity check on max_fee (shouldn't exceed reasonable bounds)
        // For platform/processing fees, max_fee shouldn't be excessively large
        // Set a protocol-wide absolute maximum of 10M stroops
        const ABSOLUTE_MAX_FEE: i128 = 10_000_000_000_000; // 10M stroops

        if max_fee > ABSOLUTE_MAX_FEE {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        // Rule 4: Fee type-specific consistency checks
        match fee_type {
            FeeType::Platform | FeeType::Processing | FeeType::Verification => {
                // For these fee types, ensure max doesn't exceed a reasonable bound
                // based on the base rate. A max of 100x base seems reasonable.
                let calculated_max_threshold = (base_fee_bps as i128)
                    .saturating_mul(100)
                    .saturating_mul(100); // 100x times BPS value * 100
                if max_fee > calculated_max_threshold && calculated_max_threshold > 0 {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
            }
            FeeType::EarlyPayment | FeeType::LatePayment | FeeType::Origination => {
                // Early/late/origination payment fees may have different thresholds
                // Allow more flexibility but still bounded
                let calculated_max_threshold = (base_fee_bps as i128)
                    .saturating_mul(500)
                    .saturating_mul(100); // 500x for flexibility
                if max_fee > calculated_max_threshold && calculated_max_threshold > 0 {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
            }
        }

        Ok(())
    }

    /// Validate consistency across all fee structures in the system.
    ///
    /// # Cross-Type Consistency Rules
    /// 1. LatePayment `min_fee` must be greater than or equal to Platform `min_fee`
    /// 2. Total of all active `min_fee` values shouldn't exceed half the protocol's maximum
    /// 3. LatePayment fees must have higher or equal `max_fee` bounds than Platform fees
    ///
    /// # Errors
    /// - `InvalidFeeConfiguration` if cross-type consistency violations detected
    pub fn validate_cross_fee_consistency(
        env: &Env,
        fee_type: &FeeType,
        min_fee: i128,
        max_fee: i128,
        is_active: bool,
    ) -> Result<(), QuickLendXError> {
        let fee_structures: Vec<FeeStructure> = match env.storage().instance().get(&FEE_CONFIG_KEY)
        {
            Some(structures) => structures,
            None => return Ok(()), // No existing structures, skip cross-check
        };

        // Check rule 1: For LatePayment, ensure it doesn't undercut regular fees
        if *fee_type == FeeType::LatePayment {
            for structure in fee_structures.iter() {
                if structure.fee_type == FeeType::Platform && min_fee < structure.min_fee {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
            }
        }

        // Check rule 2: Validate total system fee exposure isn't unreasonable
        let mut total_active_min_fees: i128 = 0;
        for structure in fee_structures.iter() {
            // Accumulate total active minimum fees, checking for i128 overflow.
            // Exclude the structure being updated/replaced to avoid double-counting.
            if structure.is_active && structure.fee_type != *fee_type {
                total_active_min_fees = total_active_min_fees
                    .checked_add(structure.min_fee)
                    .ok_or(QuickLendXError::ArithmeticOverflow)?;
            }
        }

        // Add the current fee being configured only when it will be active
        if is_active {
            total_active_min_fees = total_active_min_fees
                .checked_add(min_fee)
                .ok_or(QuickLendXError::ArithmeticOverflow)?;
        }

        // Total min fees shouldn't exceed half the protocol max
        const PROTOCOL_MAX_SINGLE_TRANSACTION: i128 = 5_000_000_000_000; // 5M stroops
        const MAX_TOTAL_MIN_FEES: i128 = PROTOCOL_MAX_SINGLE_TRANSACTION / 2;

        if total_active_min_fees > MAX_TOTAL_MIN_FEES {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        // Check rule 3: LatePayment max_fee must be >= Platform max_fee (both directions)
        for i in 0..fee_structures.len() {
            let structure = fee_structures.get(i).unwrap();
            match fee_type {
                FeeType::LatePayment
                    if structure.fee_type == FeeType::Platform && max_fee < structure.max_fee =>
                {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
                FeeType::Platform
                    if structure.fee_type == FeeType::LatePayment
                        && max_fee > structure.max_fee =>
                {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
                _ => {}
            }
        }

        Ok(())
    }

    pub fn update_fee_structure(
        env: &Env,
        admin: &Address,
        fee_type: FeeType,
        base_fee_bps: u32,
        min_fee: i128,
        max_fee: i128,
        is_active: bool,
    ) -> Result<FeeStructure, QuickLendXError> {
        admin.require_auth();
        crate::AdminStorage::require_admin(env, admin)?;
        if base_fee_bps > MAX_FEE_BPS {
            return Err(QuickLendXError::InvalidFeeBasisPoints);
        }

        // Apply comprehensive consistency checks
        Self::validate_fee_structure_consistency(&fee_type, base_fee_bps, min_fee, max_fee)?;
        Self::validate_cross_fee_consistency(env, &fee_type, min_fee, max_fee, is_active)?;
        let mut fee_structures: Vec<FeeStructure> = env
            .storage()
            .instance()
            .get(&FEE_CONFIG_KEY)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        let mut found = false;
        let mut old_bps = 0u32;
        let mut old_min_fee: i128 = 0;
        let mut old_max_fee: i128 = 0;
        let mut old_is_active = false;
        let updated_structure = FeeStructure {
            fee_type: fee_type.clone(),
            base_fee_bps,
            min_fee,
            max_fee,
            is_active,
            updated_at: env.ledger().timestamp(),
            updated_by: admin.clone(),
        };
        for i in 0..fee_structures.len() {
            if let Some(structure) = fee_structures.get(i) {
                if structure.fee_type == fee_type {
                    old_bps = structure.base_fee_bps;
                    old_min_fee = structure.min_fee;
                    old_max_fee = structure.max_fee;
                    old_is_active = structure.is_active;
                    fee_structures.set(i, updated_structure.clone());
                    found = true;
                    break;
                }
            }
        }
        if !found {
            fee_structures.push_back(updated_structure.clone());
        }
        env.storage()
            .instance()
            .set(&FEE_CONFIG_KEY, &fee_structures);
        events::emit_fee_structure_updated(env, &fee_type, old_bps, base_fee_bps, admin);

        // Tamper-evident audit entry (atomic with storage write above via Soroban tx semantics)
        let old_str = if found {
            Some(fmt_fee_structure(
                env,
                old_bps,
                old_min_fee,
                old_max_fee,
                old_is_active,
            ))
        } else {
            None
        };
        log_config_change(
            env,
            AuditOperation::ConfigFeeStructureChanged,
            admin.clone(),
            fee_type_label(&fee_type),
            old_str,
            Some(fmt_fee_structure(
                env,
                base_fee_bps,
                min_fee,
                max_fee,
                is_active,
            )),
        )?;

        Ok(updated_structure)
    }

    /// Calculate deterministic transaction fees for a user and payment-timing context.
    ///
    /// Fee application order is intentionally fixed so the same inputs always produce
    /// the same output:
    /// 1. Compute each active fee's raw basis-point amount.
    /// 2. Clamp the raw fee into that structure's `[min_fee, max_fee]` range.
    /// 3. Apply the user's volume-tier discount to every fee except `LatePayment`.
    /// 4. Apply the early-payment discount to the `Platform` fee only.
    /// 5. Apply the late-payment surcharge to the `LatePayment` fee only (validated
    ///    to not exceed `MAX_LATE_PAYMENT_PENALTY_BPS` = 5,000 bps).
    /// 6. Enforce whole-transaction bound: if `total_fees >= transaction_amount`,
    ///    return `Err(QuickLendXError::InvalidAmount)` so fee quotes never consume
    ///    or exceed the transaction principal.
    ///
    /// # Security notes
    /// - Uses checked BPS multiplication to fail safely on overflow.
    /// - Uses checked addition for total fee aggregation.
    /// - Rejects `late_payment_penalty_bps > MAX_LATE_PAYMENT_PENALTY_BPS` with
    ///   `QuickLendXError::InvalidFeeBasisPoints`.
    /// - Iterates only over configured fee structures, keeping work deterministic.
    /// - Uses integer division throughout, so rounding always truncates toward zero.
    /// - Guarantees fee quote is strictly less than `transaction_amount` (`0 <= total_fees < amount`).
    pub fn calculate_total_fees(
        env: &Env,
        user: &Address,
        transaction_amount: i128,
        is_early_payment: bool,
        is_late_payment: bool,
        late_payment_penalty_bps: Option<u32>,
    ) -> Result<i128, QuickLendXError> {
        if transaction_amount <= 0 {
            return Err(QuickLendXError::InvalidAmount);
        }
        if let Some(penalty_bps) = late_payment_penalty_bps {
            if penalty_bps > MAX_LATE_PAYMENT_PENALTY_BPS {
                return Err(QuickLendXError::InvalidFeeBasisPoints);
            }
        }
        let fee_structures: Vec<FeeStructure> = env
            .storage()
            .instance()
            .get(&FEE_CONFIG_KEY)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        let user_volume_data = Self::get_user_volume(env, user);
        let tier_discount = Self::get_tier_discount(&user_volume_data.current_tier);
        let mut total_fees: i128 = 0;
        for structure in fee_structures.iter() {
            if !structure.is_active {
                continue;
            }
            if structure.fee_type == FeeType::EarlyPayment && !is_early_payment {
                continue;
            }
            if structure.fee_type == FeeType::LatePayment && !is_late_payment {
                continue;
            }
            let mut fee = Self::calculate_base_fee(&structure, transaction_amount)?;
            if structure.fee_type != FeeType::LatePayment {
                let discount = Self::checked_mul_div(fee, tier_discount as i128, BPS_DENOMINATOR)?;
                fee = fee
                    .checked_sub(discount)
                    .ok_or(QuickLendXError::ArithmeticOverflow)?;
            }
            if is_early_payment && structure.fee_type == FeeType::Platform {
                let early =
                    Self::checked_mul_div(fee, EARLY_PLATFORM_DISCOUNT_BPS, BPS_DENOMINATOR)?;
                fee = fee
                    .checked_sub(early)
                    .ok_or(QuickLendXError::ArithmeticOverflow)?;
            }
            if is_late_payment && structure.fee_type == FeeType::LatePayment {
                let surcharge_bps =
                    late_payment_penalty_bps.unwrap_or(LATE_FEE_SURCHARGE_BPS as u32) as i128;
                let late = Self::checked_mul_div(fee, surcharge_bps, BPS_DENOMINATOR)?;
                fee = fee
                    .checked_add(late)
                    .ok_or(QuickLendXError::ArithmeticOverflow)?;
            }
            total_fees = Self::checked_add(total_fees, fee)?;
        }
        if total_fees >= transaction_amount {
            return Err(QuickLendXError::InvalidAmount);
        }
        Ok(total_fees)
    }

    /// Calculate the raw fee for one structure and clamp it to the configured bounds.
    ///
    /// The clamp happens before tier discounts or timing modifiers so that the contract
    /// always applies discounts and penalties to a bounded intermediate value.
    ///
    /// Uses checked BPS multiplication to detect overflow and return
    /// `QuickLendXError::ArithmeticOverflow` instead of wrapping.
    fn calculate_base_fee(structure: &FeeStructure, amount: i128) -> Result<i128, QuickLendXError> {
        let fee = Self::checked_mul_div(amount, structure.base_fee_bps as i128, BPS_DENOMINATOR)?;
        let fee = if fee < structure.min_fee {
            structure.min_fee
        } else if fee > structure.max_fee {
            structure.max_fee
        } else {
            fee
        };
        Ok(fee)
    }

    /// Return the fixed discount, in basis points, for a user's current volume tier.
    fn get_tier_discount(tier: &VolumeTier) -> u32 {
        match tier {
            VolumeTier::Standard => 0,
            VolumeTier::Silver => 500,
            VolumeTier::Gold => 1000,
            VolumeTier::Platinum => 1500,
        }
    }

    pub fn get_user_volume(env: &Env, user: &Address) -> UserVolumeData {
        let key = (VOLUME_KEY, user.clone());
        let res = env.storage().persistent().get(&key);
        if res.is_some() {
            crate::storage::extend_persistent_ttl(env, &key);
        }
        res.unwrap_or(UserVolumeData {
            user: user.clone(),
            total_volume: 0,
            transaction_count: 0,
            current_tier: VolumeTier::Standard,
            last_updated: env.ledger().timestamp(),
        })
    }

    /// Update a user's cumulative transaction volume and derived discount tier.
    ///
    /// Tier thresholds are monotonic and based only on persisted cumulative volume,
    /// which keeps the derived tier deterministic for repeated inputs.
    ///
    /// Uses checked volume accumulation so overflow is rejected by
    /// `QuickLendXError::ArithmeticOverflow`.
    pub fn update_user_volume(
        env: &Env,
        user: &Address,
        transaction_amount: i128,
    ) -> Result<UserVolumeData, QuickLendXError> {
        let mut volume_data = Self::get_user_volume(env, user);
        volume_data.total_volume = Self::checked_add(volume_data.total_volume, transaction_amount)?;
        volume_data.transaction_count = volume_data.transaction_count.saturating_add(1);
        volume_data.last_updated = env.ledger().timestamp();
        volume_data.current_tier = if volume_data.total_volume >= 1_000_000_000_000 {
            VolumeTier::Platinum
        } else if volume_data.total_volume >= 500_000_000_000 {
            VolumeTier::Gold
        } else if volume_data.total_volume >= 100_000_000_000 {
            VolumeTier::Silver
        } else {
            VolumeTier::Standard
        };
        let key = (VOLUME_KEY, user.clone());
        env.storage().persistent().set(&key, &volume_data);
        crate::storage::extend_persistent_ttl(env, &key);
        Ok(volume_data)
    }

    /// Validate a fee collection map before persisting.
    fn validate_fee_collection_map(
        fees_collected: &Map<FeeType, i128>,
        total_amount: i128,
    ) -> Result<(), QuickLendXError> {
        let mut computed_total: i128 = 0;

        for fee_type in fees_collected.keys() {
            let amount = fees_collected.get(fee_type).unwrap_or(0);

            if amount < 0 {
                return Err(QuickLendXError::InvalidAmount);
            }

            computed_total = Self::checked_add(computed_total, amount)?;
        }

        if computed_total != total_amount {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        Ok(())
    }

    pub fn collect_fees(
        env: &Env,
        user: &Address,
        fees_collected: Map<FeeType, i128>,
        total_amount: i128,
    ) -> Result<(), QuickLendXError> {
        if total_amount <= 0 {
            return Err(QuickLendXError::InvalidAmount);
        }

        // Validate the map: no negatives, sum == total_amount.
        // Missing fee types are acceptable (treated as zero).
        Self::validate_fee_collection_map(&fees_collected, total_amount)?;

        let period = Self::get_current_period(env);
        let key = (REVENUE_KEY, period);
        let mut revenue_data: RevenueData =
            env.storage().persistent().get(&key).unwrap_or(RevenueData {
                period,
                total_collected: 0,
                fees_by_type: Map::new(env),
                total_distributed: 0,
                pending_distribution: 0,
                transaction_count: 0,
            });

        revenue_data.total_collected =
            Self::checked_add(revenue_data.total_collected, total_amount)?;
        revenue_data.pending_distribution =
            Self::checked_add(revenue_data.pending_distribution, total_amount)?;
        revenue_data.transaction_count = revenue_data.transaction_count.saturating_add(1);

        // Merge incoming fees into existing period map rather than overwriting.
        // This preserves fees collected in earlier calls within the same period.
        for fee_type in fees_collected.keys() {
            let amount = fees_collected.get(fee_type.clone()).unwrap_or(0);
            let existing: i128 = revenue_data.fees_by_type.get(fee_type.clone()).unwrap_or(0);
            let merged = Self::checked_add(existing, amount)?;
            revenue_data.fees_by_type.set(fee_type, merged);
        }

        env.storage().persistent().set(&key, &revenue_data);
        crate::storage::extend_persistent_ttl(env, &key);
        Self::update_user_volume(env, user, total_amount)?;
        Ok(())
    }

    /// Collect an origination fee but keep it out of distributable revenue
    /// until its escrow is released. A refunded escrow can then reverse the fee.
    pub fn collect_origination_fee(
        env: &Env,
        user: &Address,
        invoice_id: &BytesN<32>,
        amount: i128,
    ) -> Result<(), QuickLendXError> {
        if amount <= 0 {
            return Err(QuickLendXError::InvalidAmount);
        }

        let hold_key = (ORIGINATION_HOLD_KEY.clone(), invoice_id.clone());
        if env.storage().instance().has(&hold_key) {
            return Err(QuickLendXError::InvoiceAlreadyFunded);
        }

        let mut fees_collected = Map::new(env);
        fees_collected.set(FeeType::Origination, amount);
        Self::collect_fees(env, user, fees_collected, amount)?;

        let period = Self::get_current_period(env);
        let revenue_key = (REVENUE_KEY, period);
        let mut revenue_data: RevenueData = env
            .storage()
            .instance()
            .get(&revenue_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        revenue_data.pending_distribution = revenue_data
            .pending_distribution
            .checked_sub(amount)
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;
        env.storage().instance().set(&revenue_key, &revenue_data);
        env.storage().instance().set(&hold_key, &(period, amount));
        Ok(())
    }

    pub(crate) fn get_held_origination_fee(env: &Env, invoice_id: &BytesN<32>) -> Option<i128> {
        let hold_key = (ORIGINATION_HOLD_KEY.clone(), invoice_id.clone());
        env.storage()
            .instance()
            .get::<_, (u64, i128)>(&hold_key)
            .map(|(_, amount)| amount)
    }

    /// Make a withheld origination fee distributable once the escrow is paid
    /// to the business and can no longer be refunded.
    pub(crate) fn release_origination_fee(
        env: &Env,
        invoice_id: &BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        let hold_key = (ORIGINATION_HOLD_KEY.clone(), invoice_id.clone());
        let Some((period, amount)) = env.storage().instance().get::<_, (u64, i128)>(&hold_key)
        else {
            return Ok(());
        };

        let revenue_key = (REVENUE_KEY, period);
        let mut revenue_data: RevenueData = env
            .storage()
            .instance()
            .get(&revenue_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        revenue_data.pending_distribution =
            Self::checked_add(revenue_data.pending_distribution, amount)?;
        env.storage().instance().set(&revenue_key, &revenue_data);
        env.storage().instance().remove(&hold_key);
        Ok(())
    }

    /// Reverse a withheld origination fee after the escrow principal is refunded.
    pub(crate) fn refund_origination_fee(
        env: &Env,
        invoice_id: &BytesN<32>,
        user: &Address,
    ) -> Result<(), QuickLendXError> {
        let hold_key = (ORIGINATION_HOLD_KEY.clone(), invoice_id.clone());
        let (period, amount) = env
            .storage()
            .instance()
            .get::<_, (u64, i128)>(&hold_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        let revenue_key = (REVENUE_KEY, period);
        let mut revenue_data: RevenueData = env
            .storage()
            .instance()
            .get(&revenue_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        revenue_data.total_collected = revenue_data
            .total_collected
            .checked_sub(amount)
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;
        let recorded_origination = revenue_data
            .fees_by_type
            .get(FeeType::Origination)
            .unwrap_or(0)
            .checked_sub(amount)
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;
        revenue_data
            .fees_by_type
            .set(FeeType::Origination, recorded_origination);
        revenue_data.transaction_count = revenue_data.transaction_count.saturating_sub(1);

        let mut volume_data = Self::get_user_volume(env, user);
        volume_data.total_volume = volume_data
            .total_volume
            .checked_sub(amount)
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;
        volume_data.transaction_count = volume_data.transaction_count.saturating_sub(1);
        volume_data.current_tier = if volume_data.total_volume >= 1_000_000_000_000 {
            VolumeTier::Platinum
        } else if volume_data.total_volume >= 500_000_000_000 {
            VolumeTier::Gold
        } else if volume_data.total_volume >= 100_000_000_000 {
            VolumeTier::Silver
        } else {
            VolumeTier::Standard
        };
        volume_data.last_updated = env.ledger().timestamp();

        env.storage().instance().set(&revenue_key, &revenue_data);
        env.storage()
            .instance()
            .set(&(VOLUME_KEY, user.clone()), &volume_data);
        env.storage().instance().remove(&hold_key);
        Ok(())
    }

    fn get_current_period(env: &Env) -> u64 {
        env.ledger().timestamp() / 2_592_000
    }

    /// Configure revenue distribution with comprehensive share validation.
    ///
    /// # Safety invariants
    /// - Each individual share must be in [0, 10_000] bps.
    /// - The sum of all shares must equal exactly 10_000 bps (100%).
    /// - `min_distribution_amount` must be non-negative.
    ///
    /// # Errors
    /// - `InvalidFeeConfiguration` if any individual share exceeds 10_000 bps.
    /// - `InvalidAmount` if shares do not sum to 10_000 or min_distribution_amount < 0.
    pub fn configure_revenue_distribution(
        env: &Env,
        admin: &Address,
        config: RevenueConfig,
    ) -> Result<(), QuickLendXError> {
        admin.require_auth();
        crate::AdminStorage::require_admin(env, admin)?;

        // Validate individual share bounds
        Self::validate_revenue_shares(
            config.treasury_share_bps,
            config.developer_share_bps,
            config.platform_share_bps,
        )?;

        // Validate min distribution amount is non-negative
        if config.min_distribution_amount < 0 {
            return Err(QuickLendXError::InvalidAmount);
        }

        // Capture old config before write
        let old_str = Self::get_revenue_split_config(env).ok().map(|c| {
            fmt_rev_dist(
                env,
                c.treasury_share_bps,
                c.developer_share_bps,
                c.platform_share_bps,
                c.min_distribution_amount,
            )
        });

        let key = symbol_short!("rev_cfg");
        env.storage().instance().set(&key, &config);

        // Tamper-evident audit entry (atomic with storage write above via Soroban tx semantics)
        log_config_change(
            env,
            AuditOperation::ConfigRevenueDistributionChanged,
            admin.clone(),
            "rev_dist",
            old_str,
            Some(fmt_rev_dist(
                env,
                config.treasury_share_bps,
                config.developer_share_bps,
                config.platform_share_bps,
                config.min_distribution_amount,
            )),
        )?;

        // Emit configuration event for audit trail
        crate::events::emit_platform_fee_config_updated(
            env,
            0, // Placeholder for old value if not available easily
            config.platform_share_bps,
            admin,
        );

        Ok(())
    }

    /// Validate that revenue shares are individually bounded and sum to 10_000 bps.
    ///
    /// # Invariants enforced
    /// - `0 <= each_share <= 10_000`
    /// - `treasury + developer + platform == 10_000`
    pub fn validate_revenue_shares(
        treasury_share_bps: u32,
        developer_share_bps: u32,
        platform_share_bps: u32,
    ) -> Result<(), QuickLendXError> {
        // Individual share bounds check
        if treasury_share_bps > 10_000
            || developer_share_bps > 10_000
            || platform_share_bps > 10_000
        {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        // Sum must equal exactly 10_000 bps (use checked arithmetic to prevent overflow)
        let total_shares = treasury_share_bps
            .checked_add(developer_share_bps)
            .and_then(|s| s.checked_add(platform_share_bps))
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;

        if total_shares != 10_000 {
            return Err(QuickLendXError::InvalidAmount);
        }

        Ok(())
    }

    /// Get current revenue split configuration
    pub fn get_revenue_split_config(env: &Env) -> Result<RevenueConfig, QuickLendXError> {
        let key = symbol_short!("rev_cfg");
        env.storage()
            .instance()
            .get(&key)
            .ok_or(QuickLendXError::StorageKeyNotFound)
    }

    /// Distribute accumulated revenue for a period according to the configured split.
    ///
    /// # Distribution algorithm
    /// 1. Treasury and developer amounts are calculated via `floor(pending * share_bps / 10_000)`.
    /// 2. Platform receives the remainder: `pending - treasury - developer`.
    /// 3. This guarantees `treasury + developer + platform == pending` (no dust loss).
    ///
    /// # Safety invariants enforced
    /// - Revenue config must exist and shares must sum to 10_000 bps.
    /// - If [`Self::get_treasury_address`] is set and `treasury_share_bps > 0`, the revenue
    ///   config's `treasury_address` must match that routing target (same on-chain fee treasury).
    /// - Uses checked BPS multiplication for revenue shares to avoid overflow when
    ///   pending distribution and share rates are large.
    /// - Idempotency: when `pending_distribution == 0`, the call returns
    ///   [`QuickLendXError::OperationNotAllowed`] so a period cannot be "re-settled" until new
    ///   fees are collected (avoids duplicate events / no-op distributions when
    ///   `min_distribution_amount == 0`).
    /// - Pending distribution must meet the minimum threshold when it is positive.
    /// - Post-distribution sum must equal the original pending amount (accounting invariant).
    /// - Each distributed amount must be non-negative.
    pub fn distribute_revenue(
        env: &Env,
        admin: &Address,
        period: u64,
    ) -> Result<(i128, i128, i128), QuickLendXError> {
        admin.require_auth();
        crate::AdminStorage::require_admin(env, admin)?;
        let config: RevenueConfig = env
            .storage()
            .instance()
            .get(&symbol_short!("rev_cfg"))
            .ok_or(QuickLendXError::StorageKeyNotFound)?;

        // Re-validate shares at distribution time (defense in depth)
        Self::validate_revenue_shares(
            config.treasury_share_bps,
            config.developer_share_bps,
            config.platform_share_bps,
        )?;

        if config.treasury_share_bps > 0 {
            if let Some(fee_treasury) = Self::get_treasury_address(env) {
                if fee_treasury != config.treasury_address {
                    return Err(QuickLendXError::InvalidFeeConfiguration);
                }
            }
        }

        let revenue_key = (REVENUE_KEY, period);
        let mut revenue_data: RevenueData = env
            .storage()
            .persistent()
            .get(&revenue_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;

        if revenue_data.pending_distribution == 0 {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        if revenue_data.pending_distribution < config.min_distribution_amount {
            return Err(QuickLendXError::InvalidAmount);
        }

        let amount = revenue_data.pending_distribution;

        // Calculate shares: treasury and developer via floor division, platform gets remainder
        let treasury_amount =
            Self::checked_mul_div(amount, config.treasury_share_bps as i128, BPS_DENOMINATOR)?;
        let developer_amount =
            Self::checked_mul_div(amount, config.developer_share_bps as i128, BPS_DENOMINATOR)?;
        let platform_amount = amount
            .checked_sub(treasury_amount)
            .and_then(|v| v.checked_sub(developer_amount))
            .ok_or(QuickLendXError::ArithmeticOverflow)?;

        // Safety: each amount must be non-negative
        if treasury_amount < 0 || developer_amount < 0 || platform_amount < 0 {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        // Accounting invariant: distributed amounts must exactly equal the pending amount
        let distributed_total = treasury_amount
            .checked_add(developer_amount)
            .and_then(|s| s.checked_add(platform_amount))
            .ok_or(QuickLendXError::InvalidFeeConfiguration)?;

        if distributed_total != amount {
            return Err(QuickLendXError::InvalidFeeConfiguration);
        }

        revenue_data.total_distributed = Self::checked_add(revenue_data.total_distributed, amount)?;
        revenue_data.pending_distribution = 0;
        env.storage().persistent().set(&revenue_key, &revenue_data);
        crate::storage::extend_persistent_ttl(env, &revenue_key);

        // Emit distribution event for transparency and auditing
        crate::events::emit_revenue_distributed(
            env,
            period,
            treasury_amount,
            developer_amount,
            platform_amount,
        );

        Ok((treasury_amount, developer_amount, platform_amount))
    }

    pub fn get_analytics(env: &Env, period: u64) -> Result<FeeAnalytics, QuickLendXError> {
        let revenue_key = (REVENUE_KEY, period);
        let revenue_data: RevenueData = env
            .storage()
            .persistent()
            .get(&revenue_key)
            .ok_or(QuickLendXError::StorageKeyNotFound)?;
        crate::storage::extend_persistent_ttl(env, &revenue_key);
        let average_fee_rate = if revenue_data.transaction_count > 0 {
            revenue_data
                .total_collected
                .checked_div(revenue_data.transaction_count as i128)
                .unwrap_or(0) // If transaction_count is 0, average is 0.
        } else {
            0
        };
        let efficiency_score = if revenue_data.total_collected > 0 {
            // Calculate distributed percentage, checking for i128 overflow during multiplication.
            let distributed_pct = revenue_data
                .total_distributed
                .checked_mul(100)
                .ok_or(QuickLendXError::ArithmeticOverflow)?
                .checked_div(revenue_data.total_collected)
                .unwrap_or(0);
            distributed_pct.min(100) as u32
        } else {
            0
        };
        Ok(FeeAnalytics {
            period,
            total_fees: revenue_data.total_collected,
            average_fee_rate,
            total_transactions: revenue_data.transaction_count,
            fee_efficiency_score: efficiency_score,
        })
    }

    pub fn validate_fee_params(
        base_fee_bps: u32,
        min_fee: i128,
        max_fee: i128,
    ) -> Result<(), QuickLendXError> {
        if base_fee_bps > MAX_FEE_BPS {
            return Err(QuickLendXError::InvalidFeeBasisPoints);
        }
        if min_fee < 0 || max_fee < 0 || max_fee < min_fee {
            return Err(QuickLendXError::InvalidAmount);
        }
        Ok(())
    }

    /// Route platform fees to treasury if configured
    pub fn route_platform_fee(
        env: &Env,
        currency: &Address,
        from: &Address,
        fee_amount: i128,
    ) -> Result<Address, QuickLendXError> {
        if fee_amount <= 0 {
            return Err(QuickLendXError::InvalidAmount);
        }

        if let Some(treasury_address) = Self::get_treasury_address(env) {
            // Transfer to treasury
            crate::payments::transfer_funds(env, currency, from, &treasury_address, fee_amount)?;
            Ok(treasury_address)
        } else {
            // Default to contract address if no treasury configured
            let contract_address = env.current_contract_address();
            crate::payments::transfer_funds(env, currency, from, &contract_address, fee_amount)?;
            Ok(contract_address)
        }
    }

    /// Initiate a two-step treasury address rotation.
    ///
    /// Only the admin can call this. A `RecipientRotationRequest` is stored
    /// with a 7-day confirmation window. The new address must call
    /// `confirm_treasury_rotation` before the deadline to prove ownership.
    /// Only one pending rotation is allowed at a time.
    pub fn initiate_treasury_rotation(
        env: &Env,
        admin: &Address,
        new_address: Address,
    ) -> Result<RecipientRotationRequest, QuickLendXError> {
        admin.require_auth();
        crate::AdminStorage::require_admin(env, admin)?;

        if env
            .storage()
            .instance()
            .get::<_, RecipientRotationRequest>(&ROTATION_KEY)
            .is_some()
        {
            return Err(QuickLendXError::RotationAlreadyPending);
        }

        let current_treasury = Self::get_treasury_address(env);
        if let Some(ref existing) = current_treasury {
            if existing == &new_address {
                return Err(QuickLendXError::InvalidAddress);
            }
        }

        let now = env.ledger().timestamp();
        let request = RecipientRotationRequest {
            new_address: new_address.clone(),
            initiated_by: admin.clone(),
            initiated_at: now,
            confirmation_deadline: now.saturating_add(ROTATION_TTL_SECONDS),
        };

        env.storage().instance().set(&ROTATION_KEY, &request);

        crate::events::emit_treasury_rotation_initiated(
            env,
            admin,
            &new_address,
            request.confirmation_deadline,
        );

        Ok(request)
    }

    #[inline]
    pub fn require_treasury_rotation_within_window(
        env: &Env,
        now: u64,
        request: &RecipientRotationRequest,
    ) -> Result<(), QuickLendXError> {
        if now
            < request
                .initiated_at
                .saturating_add(MIN_ROTATION_DELAY_SECONDS)
        {
            return Err(QuickLendXError::RotationTimelockNotElapsed);
        }
        if now > request.confirmation_deadline {
            env.storage().instance().remove(&ROTATION_KEY);
            return Err(QuickLendXError::RotationExpired);
        }
        Ok(())
    }

    /// Confirm the pending treasury rotation.
    ///
    /// The new_address from the pending request must authorize this call,
    /// proving they control the destination before funds are ever routed there.
    /// Clears the rotation request and writes the new treasury address.
    pub fn confirm_treasury_rotation(
        env: &Env,
        new_address: &Address,
    ) -> Result<Address, QuickLendXError> {
        let request: RecipientRotationRequest = env
            .storage()
            .instance()
            .get(&ROTATION_KEY)
            .ok_or(QuickLendXError::RotationNotFound)?;

        if &request.new_address != new_address {
            return Err(QuickLendXError::Unauthorized);
        }

        new_address.require_auth();

        let now = env.ledger().timestamp();

        Self::require_treasury_rotation_within_window(env, now, &request)?;

        let mut platform_config = Self::get_platform_fee_config(env)?;
        let old_treasury = platform_config.treasury_address.clone();

        platform_config.treasury_address = Some(new_address.clone());
        platform_config.updated_at = now;
        platform_config.updated_by = new_address.clone();
        env.storage()
            .instance()
            .set(&PLATFORM_FEE_KEY, &platform_config);

        env.storage().instance().remove(&ROTATION_KEY);

        if let Some(old) = old_treasury {
            crate::events::emit_treasury_rotation_confirmed(env, &old, new_address);
        }

        Ok(new_address.clone())
    }

    /// Cancel the pending treasury rotation (admin only).
    ///
    /// Can be called at any time before confirmation to abort the rotation.
    pub fn cancel_treasury_rotation(env: &Env, admin: &Address) -> Result<(), QuickLendXError> {
        admin.require_auth();
        crate::AdminStorage::require_admin(env, admin)?;

        if env
            .storage()
            .instance()
            .get::<_, RecipientRotationRequest>(&ROTATION_KEY)
            .is_none()
        {
            return Err(QuickLendXError::RotationNotFound);
        }

        env.storage().instance().remove(&ROTATION_KEY);
        crate::events::treasury_rotation_cancelled(env, admin);
        Ok(())
    }

    /// Query any pending treasury rotation request.
    pub fn get_pending_rotation(env: &Env) -> Option<RecipientRotationRequest> {
        env.storage().instance().get(&ROTATION_KEY)
    }
}
