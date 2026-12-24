# QuickLendX Protocol - Smart Contracts

[![Rust](https://img.shields.io/badge/Rust-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Soroban](https://img.shields.io/badge/Soroban-000000?style=for-the-badge&logo=stellar&logoColor=white)](https://soroban.stellar.org/)
![License](https://img.shields.io/badge/License-MIT-green.svg)

**Production-ready** smart contracts for QuickLendX, a decentralized invoice financing protocol built on Stellar's Soroban platform. These contracts enable businesses to access working capital by selling their invoices to investors through a secure, transparent, and efficient blockchain-based marketplace.

> **Note**: This is the smart contracts repository. For the full project documentation, see the [main README](../README.md).

## 📚 Table of Contents

- [Overview](#overview)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [API Reference](../docs/contracts/api-reference.md)
- [Deployment](#deployment)
- [WASM Size Budget](../docs/contracts/wasm-size.md)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Documentation](#documentation)
- [Contributing](#contributing)

## 🚀 Overview

QuickLendX is a comprehensive DeFi protocol that facilitates invoice financing through smart contracts. The protocol enables:

- **Invoice Management**: Upload, verify, and manage business invoices
- **Bidding System**: Investors can place bids on invoices with competitive rates
- **Escrow Management**: Secure fund handling through smart contract escrows
- **KYC/Verification**: Business verification and compliance features
- **Audit Trail**: Complete transaction history and audit capabilities
- **Backup & Recovery**: Data backup and restoration functionality

### Key Features

- ✅ **Multi-currency Support**: Handle invoices in various currencies
- ✅ **Rating System**: Community-driven invoice quality assessment
- ✅ **Category Management**: Organized invoice categorization
- ✅ **Tag System**: Flexible invoice tagging for better organization
- ✅ **Real-time Settlement**: Automated payment processing
- ✅ **Comprehensive Auditing**: Full audit trail and integrity validation

## 🏗️ Architecture

```
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   Frontend      │    │   Soroban       │    │   Stellar       │
│   (Next.js)     │◄──►│   Smart         │◄──►│   Network       │
│                 │    │   Contracts     │    │                 │
└─────────────────┘    └─────────────────┘    └─────────────────┘
                              │
                    ┌─────────────────┐
                    │   Core Modules  │
                    │                 │
                    │ • Invoice       │
                    │ • Bid           │
                    │ • Payment       │
                    │ • Verification  │
                    │ • Audit         │
                    │ • Backup        │
                    └─────────────────┘
```

### Core Modules

- **`invoice.rs`**: Invoice creation, management, and lifecycle
- **`bid.rs`**: Bidding system and bid management with ranking algorithms
- **`payments.rs`**: Escrow creation, release, and refund
- **`verification.rs`**: KYC, business and investor verification with risk assessment
- **`audit.rs`**: Audit trail and integrity validation
- **`backup.rs`**: Data backup and restoration
- **`analytics.rs`**: Platform metrics, reporting, and business intelligence
- **`fees.rs`**: Fee management and revenue distribution
- **`settlement.rs`**: Invoice settlement and payment processing
- **`investment.rs`**: Investment tracking and insurance
- **`notifications.rs`**: Notification system for all parties
- **`events.rs`**: Event emission and handling
- **`regulatory.rs`**: Compliance seam — no-op `require_regulatory_ok` gate called on state-changing entry points (`store_invoice`, `place_bid`), reserved for future jurisdiction-specific checks.
- **`errors.rs`**: Error definitions and handling

## ⚡ Quick Start

### Prerequisites

- **Rust** (1.70+): [Install via rustup](https://rustup.rs/)
- **Stellar CLI** (23.0.0+): [Installation Guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup)
- **Git**: [Download](https://git-scm.com/)

### Installation

```bash
# Clone the repository
git clone https://github.com/your-org/quicklendx-protocol.git
cd quicklendx-protocol/quicklendx-contracts

# Check required and optional contributor tooling
bash scripts/doctor.sh

# Build the contracts
cargo build

# Run unit tests
cargo test --lib

# Run with logs for debugging
cargo test --lib --profile release-with-logs
```

### Basic Usage Example

```rust
use soroban_sdk::{Address, String, Vec, vec};

// Initialize contract
let contract = QuickLendXContract::new();

// Create an invoice
let invoice_id = contract.store_invoice(
    &env,
    business_address,
    10000, // $100.00 in cents
    usdc_token_address,
    due_date_timestamp,
    String::from_str(&env, "Web development services"),
    InvoiceCategory::Services,
    vec![&env, String::from_str(&env, "tech"), String::from_str(&env, "development")]
)?;

// Place a bid
let bid_id = contract.place_bid(
    &env,
    investor_address,
    invoice_id,
    9500, // $95.00 bid
    10500 // $105.00 expected return
)?;
```

## API Reference

The full entrypoint inventory, function details, data structures, and usage examples are in the [Contracts API Reference](../docs/contracts/api-reference.md).

## Deployment

For a guarded test-network deployment, protocol initialization, and invoice
smoke flow, see the [Test-network deployment guide](../docs/DEPLOY_TESTNET.md).

Build and validate the contracts from `quicklendx-contracts/` with `cargo build` and `cargo test`. For an optimized production artifact, use `stellar contract build` and follow the current Stellar CLI deployment workflow.

Before deployment, verify the contract configuration and admin setup using the [admin operations guide](../docs/contracts/admin.md). The [WASM size budget](../docs/contracts/wasm-size.md) documents size thresholds and CI enforcement.

## Troubleshooting

- Build failures: install the Rust and Stellar CLI toolchains listed under [Quick Start](#quick-start), then run `cargo build`.
- Contract errors: consult the [error reference](../docs/contracts/errors.md) and [diagnostics guide](docs/diagnostics.md).
- For more detail, run `cargo test -- --nocapture` and review the failing test output.

## Security

The deployed contract (defined in `src/lib.rs`) exposes the contract entrypoints across admin, fee management, KYC/verification, invoice lifecycle, bidding, escrow, investment queries, settlement, disputes, arbiter registry, and backup management.

Every entrypoint is a thin wrapper; validation, auth and events live in the module function it delegates to.

| Entrypoint | Delegates to | Auth |
|---|---|---|
| `set_admin(admin: Address)` | `AdminStorage::set_admin_legacy` | admin |
| `get_admin()` | `AdminStorage::get_admin` | - |
| `initialize_fee_system(admin: Address)` | `FeeManager::initialize` | admin |
| `update_platform_fee_bps(fee_bps: u32)` | `FeeManager::update_platform_fee` | admin |
| `get_platform_fee_config()` | `FeeManager::get_platform_fee_config` | - |
| `calculate_profit(investment_amount: i128, payment_amount: i128)` | `profits::calculate_profit` | - |
| `invariant_self_check(admin: Address)` | `invariants::invariant_self_check` | admin |
| `audit_storage_integrity(admin: Address, domain: AuditDomain, cursor: Option<String>, limit: u32)` | `storage::StorageIntegrityAudit::audit_page` | admin |
| `initialize_protocol_limits(admin: Address)` | `ProtocolLimitsContract::initialize` | admin |
| `pause(admin: Address)` | `PauseControl::set_paused` | admin |
| `unpause(admin: Address)` | `PauseControl::set_paused` | admin |
| `is_paused()` | `PauseControl::is_paused` | - |
| `add_currency(admin, currency)` / `add_currencies_batch(admin, currencies)` | `CurrencyWhitelist` | admin; unpaused |
| `remove_currency(admin, currency)` / `remove_currencies_batch(admin, currencies)` | `CurrencyWhitelist` | admin; unpaused |
| `set_currencies(admin, currencies)` / `clear_currencies(admin)` | `CurrencyWhitelist` | admin; unpaused |
| `get_whitelisted_currencies()` / `get_whitelisted_currencies_paged(cursor, limit)` | `CurrencyWhitelist` | - |
| `get_platform_metrics()` / `export_analytics_snapshot()` | `AnalyticsCalculator` | - |
| `calculate_financial_metrics(period)` / `calculate_performance_metrics()` | `AnalyticsCalculator` | - |
| `generate_business_report(business, period)` / `generate_investor_report(investor, period)` | `AnalyticsCalculator` | - |
| `calculate_user_behavior_metrics(user)` / `calculate_investor_analytics(investor)` | `AnalyticsCalculator` | - |
| `calc_investor_perf_metrics()` | `AnalyticsCalculator` | - |
| `query_audit_logs_paged(filter, cursor, limit)` / `get_invoice_audit_trail_paged(invoice_id, cursor, limit)` | `AuditStorage` | - |
| `get_audit_entries_by_operation_paged(operation, cursor, limit)` / `get_audit_entries_by_actor_paged(actor, cursor, limit)` | `AuditStorage` | - |
| `get_audit_entry(audit_id)` / `get_audit_stats()` | `AuditStorage` | - |
| `submit_kyc_application(business: Address, kyc_data: String)` | `verification::submit_kyc_application` | business |
| `verify_business(admin: Address, business: Address)` | `verification::verify_business` | admin |
| `submit_investor_kyc(investor: Address, kyc_data: String)` | `verification::submit_investor_kyc` | investor |
| `verify_investor(investor: Address, limit: i128)` | `verification::verify_investor` | admin |
| `store_invoice(business: Address, amount: i128, currency: Address, due_date: u64, description: String, category: InvoiceCategory, tags: Vec<String>, origination_fee_bps: Option<u32>)` | `Invoice::new` + `InvoiceStorage::store_invoice` | business |
| `get_invoice(invoice_id: BytesN<32>)` | `InvoiceStorage::get_invoice` | - |
| `verify_invoice(invoice_id: BytesN<32>)` | `Invoice::verify` | admin |
| `update_invoice_status(invoice_id: BytesN<32>, status: InvoiceStatus)` | `InvoiceStorage::update_invoice` | admin |
| `cancel_invoice(invoice_id: BytesN<32>)` | `invoice.cancel` | business |
| `get_available_invoices()` | `InvoiceStorage::get_invoices_by_status` | - |
| `get_business_invoices(business: Address)` | `InvoiceStorage::get_business_invoices` | - |
| `get_total_invoice_count()` | `InvoiceStorage::get_total_count` | - |
| `place_bid(investor: Address, invoice_id: BytesN<32>, bid_amount: i128, expected_return: i128, salt: BytesN<32>)` | `BidStorage::store_bid` | investor |
| `accept_bid_and_fund(invoice_id: BytesN<32>, bid_id: BytesN<32>)` | `escrow::accept_bid_and_fund` | business |
| `accept_bid_and_fund_with_key(invoice_id: BytesN<32>, bid_id: BytesN<32>, request_key: BytesN<32>)` | `escrow::accept_bid_and_fund_with_key` | business |
| `accept_bid(invoice_id: BytesN<32>, bid_id: BytesN<32>)` | `escrow::accept_bid_and_fund` | business |
| `open_credit_line(investor: Address, business: Address, currency: Address, limit: i128, rate_bps: u32, max_tenor_secs: u64, expires_at: u64)` | `credit_line::open_credit_line` | investor |
| `draw_credit_line(line_id: BytesN<32>, invoice_id: BytesN<32>)` | `credit_line::draw_credit_line` | business |
| `freeze_credit_line(line_id: BytesN<32>)` | `credit_line::freeze_credit_line` | investor |
| `close_credit_line(line_id: BytesN<32>)` | `credit_line::close_credit_line` | investor |
| `get_credit_line(line_id: BytesN<32>)` | `credit_line::get_credit_line` | - |
| `get_credit_lines_for_business(business: Address, cursor: Option<String>, limit: u32)` | `credit_line::get_credit_lines_for_business` | - |
| `get_credit_lines_for_investor(investor: Address, cursor: Option<String>, limit: u32)` | `credit_line::get_credit_lines_for_investor` | - |
| `withdraw_bid(bid_id: BytesN<32>)` | `BidStorage::update_bid` | investor |
| `cleanup_expired_bids(invoice_id: BytesN<32>)` | `BidStorage::cleanup_expired_bids` | - |
| `get_bid(bid_id: BytesN<32>)` | `BidStorage::get_bid` | - |
| `get_bids_for_invoice(invoice_id: BytesN<32>)` | `BidStorage::get_bids_for_invoice` | - |
| `get_ranked_bids(invoice_id: BytesN<32>)` | `BidStorage::rank_bids` | - |
| `get_ranked_bids_paged(invoice_id: BytesN<32>, cursor: Option<String>, limit: u32)` | `BidStorage::rank_bids_paged` | - |
| `get_best_bid(invoice_id: BytesN<32>)` | `BidStorage::get_best_bid` | - |
| `get_bids_by_status(invoice_id: BytesN<32>, status: BidStatus)` | `BidStorage::get_bids_by_status` | - |
| `get_bids_by_investor(invoice_id: BytesN<32>, investor: Address)` | `BidStorage::get_bids_by_investor` | - |
| `get_investor_active_exposure(investor: Address)` | `payments::get_investor_exposure` | - |
| `get_investor_available_capacity(investor: Address)` | `payments::get_investor_available_capacity` | - |
| `validate_funding_commitment(investor: Address, amount: i128)` | `payments::validate_funding_commitment` | - |
| `get_escrow_details(invoice_id: BytesN<32>)` | `EscrowStorage::get_escrow_by_invoice` | - |
| `release_escrow(invoice_id: BytesN<32>, business: Address)` | `payments::release_escrow` | business |
| `get_investment(invoice_id: BytesN<32>)` | `InvestmentStorage::get_investment_by_invoice` | - |
| `get_invoice_investment(invoice_id: BytesN<32>)` | `InvestmentStorage::get_investment_by_invoice` | - |
| `get_investments_by_investor(investor: Address)` | `InvestmentStorage::get_investments_by_investor` | - |
| `withdraw_investment(invoice_id: BytesN<32>, investor: Address)` | `escrow::withdraw_investment` | investor |
| `process_partial_payment(invoice_id: BytesN<32>, payment_amount: i128, transaction_id: String)` | `settlement::process_partial_payment` | - |
| `settle_invoice(invoice_id: BytesN<32>, payment_amount: i128, snap: Investment)` | `settlement::settle_invoice` | - |
| `get_invoice_progress(invoice_id: BytesN<32>)` | `settlement::get_invoice_progress` | - |
| `get_payment_count(invoice_id: BytesN<32>)` | `settlement::get_payment_count` | - |
| `get_payment_records(invoice_id: BytesN<32>, from: u32, limit: u32)` | `settlement::get_payment_records` | - |
| `is_invoice_finalized(invoice_id: BytesN<32>)` | `settlement::is_invoice_finalized` | - |
| `get_settlement_batch_size()` | `settlement::default_settlement_batch_size_soft_cap` | - |
| `get_settlement_batch_size_max()` | `settlement::max_settlement_batch_size_soft_cap` | - |
| `create_dispute(invoice_id: BytesN<32>, creator: Address, reason: String, evidence: String)` | `dispute::create_dispute` | creator |
| `put_dispute_under_review(invoice_id: BytesN<32>, admin: Address)` | `dispute::put_dispute_under_review` | admin |
| `resolve_dispute(invoice_id: BytesN<32>, admin: Address, resolution: String)` | `dispute::resolve_dispute` | admin |
| `resolve_dispute_structured(invoice_id: BytesN<32>, admin: Address, outcome: DisputeResolution, note: String)` | `dispute::resolve_dispute_structured` | admin |
| `get_dispute_details(invoice_id: BytesN<32>)` | `dispute::get_dispute_details` | - |
| `get_invoices_with_disputes()` | `dispute::get_invoices_with_disputes` | - |
| `get_invoices_by_dispute_status(status: DisputeStatus)` | `dispute::get_invoices_by_dispute_status` | - |
| `get_dispute_timeline(invoice_id: BytesN<32>, offset: u32, limit: u32)` | `dispute_timeline::get_dispute_timeline` | - |
| `update_dispute_evidence(invoice_id: BytesN<32>, creator: Address, new_evidence: String)` | `verification::validate_dispute_evidence` | creator |
| `register_arbiter(admin: Address, arbiter: Address)` | `ArbiterStorage::register_arbiter` | admin |
| `unregister_arbiter(admin: Address, arbiter: Address)` | `ArbiterStorage::unregister_arbiter` | admin |
| `list_arbiters()` | `ArbiterStorage::list_arbiters` | - |
| `is_arbiter(addr: Address)` | `ArbiterStorage::is_arbiter` | - |
| `create_backup(admin: Address, description: String)` | `BackupStorage::store_backup` | admin |
| `restore_backup(admin: Address, backup_id: BytesN<32>)` | `BackupStorage::restore_from_backup` | admin |
| `set_backup_retention_policy(admin: Address, max_backups: u32, max_age_seconds: u64, enabled: bool)` | `BackupStorage::set_retention_policy` | admin |
| `archive_backup(admin: Address, backup_id: BytesN<32>)` | `BackupStorage::update_backup` | admin |
| `cleanup_backups(admin: Address)` | `BackupStorage::cleanup_old_backups` | admin |
| `get_backups()` | `BackupStorage::get_all_backups` | - |
| `get_backup_details(backup_id: BytesN<32>)` | `BackupStorage::get_backup` | - |
| `validate_backup(backup_id: BytesN<32>)` | `BackupStorage::validate_backup` | - |
| `preview_cleanup_backups()` | `BackupStorage::preview_cleanup_old_backups` | - |
| `initialize(params: InitializationParams)` | `ProtocolInitializer::initialize` | `params.admin` (once) |
| `is_initialized()` | `ProtocolInitializer::is_initialized` | — |
| `get_version()` | `ProtocolInitializer::get_version` | — |
| `get_freshness(indexed_ledger_seq: u32, indexed_ledger_timestamp: u64, offset: u32)` | `FreshnessMetadata::from_env` | — (read-only, no auth) |
| `get_protocol_config()` | `ProtocolInitializer::get_protocol_config` | — |
| `preview_protocol_config(admin, params: ProtocolConfigParams)` | `ProtocolInitializer::preview_protocol_config` | admin (read-only) |
| `set_protocol_config(admin, min_invoice_amount, max_due_date_days, grace_period_seconds, backfill_max_batch_size)` | `ProtocolInitializer::set_protocol_config` | admin |
| `set_fee_config(admin, fee_bps)` | `ProtocolInitializer::set_fee_config` | admin |
| `set_treasury(admin, treasury)` | `ProtocolInitializer::set_treasury` | admin |
| `get_fee_bps()` | `ProtocolInitializer::get_fee_bps` | — |
| `get_treasury()` | `ProtocolInitializer::get_treasury` | — |
| `get_min_invoice_amount()` | `ProtocolInitializer::get_min_invoice_amount` | — |
| `get_max_due_date_days()` | `ProtocolInitializer::get_max_due_date_days` | — |
| `get_grace_period_seconds()` | `ProtocolInitializer::get_grace_period_seconds` | — |
| `get_corridors()` | `ProtocolInitializer::get_corridors` | — |
| `get_current_admin()` | `AdminStorage::get_admin` | — |
| `transfer_admin(current_admin, new_admin)` | `AdminStorage::transfer_admin` (records a pending transfer when two-step is on) | current admin |
| `initiate_admin_transfer(current_admin, pending_admin)` | `AdminStorage::initiate_admin_transfer` | current admin |
| `accept_admin_transfer(pending_admin)` | `AdminStorage::accept_admin_transfer` | pending admin |
| `cancel_admin_transfer(current_admin)` | `AdminStorage::cancel_admin_transfer` | current admin |
| `set_two_step_enabled(admin, enabled)` | `AdminStorage::set_two_step_enabled` | admin |
| `is_two_step_enabled()` | `AdminStorage::is_two_step_enabled` | — |
| `get_pending_admin()` | `AdminStorage::get_pending_admin` | — |
| `store_invoice(business, amount, currency, due_date, description, category, tags, origination_fee_bps, late_payment_penalty_bps, early_payment_discount_bps, nonce)` | `Invoice::new` + `InvoiceStorage::store_invoice` (see order of checks below) | business |
| `upload_invoice(business, amount, currency, due_date, description, category, tags, origination_fee_bps, late_payment_penalty_bps, early_payment_discount_bps)` | Bound checks (`require_description_bound`, `require_tags_bound`) + `Invoice::new_with_fee_settings` + `InvoiceStorage::store_invoice` | business |
| `set_invoice_lock(admin, invoice_id, lock)` | `InvoiceStorage::set_invoice_lock`; the invoice must exist | admin (`require_admin_auth`) |
| `get_invoice_lock(invoice_id)` | `InvoiceStorage::get_invoice_lock` | — |
| `get_invoice(invoice_id)` | `InvoiceStorage::get` | — |
| `get_business_invoices(business)` | `InvoiceStorage::get_business_invoices` | — |
| `get_invoices_by_status(status)` | `InvoiceStorage::get_invoices_by_status` | — |
| `get_total_invoice_count()` | `InvoiceStorage::get_total_count` | — |
| `get_invoice_count_by_status(status)` | status index length | — |
| `get_invoices_by_customer(customer_name)` | `InvoiceStorage::get_by_customer` | — |
| `get_invoices_by_tax_id(tax_id)` | `InvoiceStorage::get_by_tax_id` | — |
| `get_invoices_by_status_batch(invoice_ids)` | status per ID, at most `MAX_INPUT_STATUS_BATCH_SIZE` IDs | — |
| `verify_invoice(admin, invoice_id)` | `Invoice::verify` | admin (`require_admin_auth`) |
| `update_invoice_metadata(business, invoice_id, metadata)` | `Invoice::update_metadata` | business (inside `Invoice`) |
| `clear_invoice_metadata(business, invoice_id)` | `Invoice::clear_metadata` | business (inside `Invoice`) |
| `add_invoice_tag(business, invoice_id, tag)` | `Invoice::add_tag` | business (wrapper, after ownership check) |
| `remove_invoice_tag(business, invoice_id, tag)` | `Invoice::remove_tag` | business (wrapper, after ownership check) |
| `update_invoice_category(business, invoice_id, category)` | `Invoice::update_category` | business (wrapper, after ownership check) |

`initialize` succeeds once. Repeating it with identical params returns `Ok(())`;
any other params return `OperationNotAllowed`. There is no standalone
`initialize_admin`: the admin is installed only by `initialize`. If a
deployment already has an admin from an older flow, only that admin can
complete `initialize`.

`store_invoice` checks, in order: the business signature; idempotency (the key
is `sha256("inv_create" || business || nonce)`, so a repeated
`(business, nonce)` returns the original ID and another business reusing the
nonce gets its own invoice); the per-address rate limit and input size bounds;
KYC, regulatory, currency whitelist and protocol limits (minimum amount, due
date horizon, invoices per business); `Invoice::new`; storage; the
`invoice_uploaded` event, the audit entry and the notification; and finally
the idempotency record. Invoice IDs come from `Invoice::new`, which mixes the
ledger timestamp, sequence and a monotonic counter, so invoices created in the
same ledger get distinct IDs.

### Core Functions

#### Invoice Management

##### `store_invoice`

Creates and stores a new invoice in the contract.

```rust
pub fn store_invoice(
    env: Env,
    business: Address,
    amount: i128,
    currency: Address,
    due_date: u64,
    description: String,
    category: InvoiceCategory,
    tags: Vec<String>,
) -> Result<BytesN<32>, QuickLendXError>
```

**Parameters:**

- `business`: Address of the business creating the invoice
- `amount`: Invoice amount in the token's smallest indivisible unit (e.g. 1 000 000 for 1.000000 USDC with 6 decimals, or 10 000 000 for 1 XLM with 7 decimals). The contract stores this value verbatim — **no decimal conversion is performed internally**. See [`docs/contracts/token-decimals.md`](../docs/contracts/token-decimals.md) for the full explanation and integration examples.
- `currency`: Token address for the invoice currency
- `due_date`: Unix timestamp for invoice due date
- `description`: Human-readable invoice description
- `category`: Invoice category (Services, Goods, etc.)
- `tags`: Array of tags for categorization

**Returns:** Invoice ID (32-byte hash)

**Example:**

```rust
let invoice_id = contract.store_invoice(
    &env,
    business_addr,
    10000, // $100.00
    usdc_addr,
    1735689600, // Jan 1, 2025
    String::from_str(&env, "Consulting services"),
    InvoiceCategory::Services,
    vec![&env, String::from_str(&env, "consulting")]
)?;
```

##### `get_invoice`

Retrieves invoice details by ID.

```rust
pub fn get_invoice(env: Env, invoice_id: BytesN<32>) -> Result<Invoice, QuickLendXError>
```

##### `update_invoice_status`

Updates the status of an invoice.

```rust
pub fn update_invoice_status(
    env: Env,
    invoice_id: BytesN<32>,
    new_status: InvoiceStatus,
) -> Result<(), QuickLendXError>
```

#### Bidding System

##### `place_bid`

Places a bid on an available invoice.

```rust
pub fn place_bid(
    env: Env,
    investor: Address,
    invoice_id: BytesN<32>,
    bid_amount: i128,
    expected_return: i128,
) -> Result<BytesN<32>, QuickLendXError>
```

**Parameters:**

- `investor`: Address of the investor placing the bid
- `invoice_id`: ID of the invoice to bid on
- `bid_amount`: Amount the investor is willing to pay
- `expected_return`: Expected return amount

**Returns:** Bid ID

##### `accept_bid`

Accepts a bid on an invoice, creating an escrow.

```rust
pub fn accept_bid(
    env: Env,
    invoice_id: BytesN<32>,
    bid_id: BytesN<32>,
) -> Result<(), QuickLendXError>
```

#### Payment & Escrow

##### `release_escrow_funds`

Releases a funded invoice's escrow to the business. The invoice must be
`Funded` and the escrow `Held`; the escrow's business must authorize the call.

```rust
pub fn release_escrow_funds(env: Env, invoice_id: BytesN<32>) -> Result<(), QuickLendXError>
```

##### `refund_escrow_funds`

Refunds a funded invoice's escrow back to the investor. Authorized for the
contract admin or the invoice's business.

```rust
pub fn refund_escrow_funds(
    env: Env,
    invoice_id: BytesN<32>,
    caller: Address,
) -> Result<(), QuickLendXError>
```

##### `get_escrow_status`

Returns the escrow status (`Held`, `Released` or `Refunded`) for an invoice.

```rust
pub fn get_escrow_status(
    env: Env,
    invoice_id: BytesN<32>,
) -> Result<EscrowStatus, QuickLendXError>
```

##### `approve_early_escrow_release`

Records a caller's approval for an early escrow release.

```rust
pub fn approve_early_escrow_release(
    env: Env,
    invoice_id: BytesN<32>,
    caller: Address,
) -> Result<(), QuickLendXError>
```

#### Invoice completion & freeze

##### `complete_invoice`

Marks an invoice as completed (paid) by its owning business. Idempotent on
`nonce`.

```rust
pub fn complete_invoice(
    env: Env,
    caller: Address,
    invoice_id: BytesN<32>,
    nonce: BytesN<32>,
) -> Result<(), QuickLendXError>
```

##### `freeze_invoice`

Freezes an invoice (admin only) and emits an `InvoiceFrozen` event.

```rust
pub fn freeze_invoice(
    env: Env,
    admin: Address,
    invoice_id: BytesN<32>,
    reason: BusinessFreezeReason,
) -> Result<(), QuickLendXError>
```

#### Verification & KYC

##### `submit_kyc_application`

Submits KYC application for business verification.

```rust
pub fn submit_kyc_application(
    env: Env,
    business: Address,
    kyc_data: String,
) -> Result<(), QuickLendXError>
```

##### `verify_business`

Verifies a business (admin only).

```rust
pub fn verify_business(
    env: Env,
    admin: Address,
    business: Address,
) -> Result<(), QuickLendXError>
```

#### Query Functions (Paginated)

##### `get_business_invoices_paged`

Retrieves invoices for a business with pagination and optional status filtering.

```rust
pub fn get_business_invoices_paged(
    env: Env,
    business: Address,
    status_filter: Option<InvoiceStatus>,
    cursor: Option<String>,
    limit: u32,
) -> Result<InvoicePage, QuickLendXError>
```

**Parameters:**

- `business`: Address of the business
- `status_filter`: Optional status filter (None returns all statuses)
- `cursor`: `None` for the first page, otherwise the exact `next_cursor` from
  the preceding response
- `limit`: Maximum number of results to return

**Returns:** `InvoicePage` containing invoice IDs, total count, generation,
`has_more`, and an optional opaque `next_cursor`. Results are sorted newest
first by `created_at`. Cursors are rejected with `UnstableCursor` if the
business invoice index changes.

**Example:**

```rust
// Get first 10 verified invoices for a business
let first_page = contract.get_business_invoices_paged(
    &env,
    business_addr,
    Some(InvoiceStatus::Verified),
    None,  // cursor
    10  // limit
);

// Get next 10 invoices
let second_page = contract.get_business_invoices_paged(
    &env,
    business_addr,
    Some(InvoiceStatus::Verified),
    first_page.next_cursor,
    10  // limit
);
```

##### `get_investor_investments_paged`

Retrieves investments for an investor with pagination and optional status filtering.

```rust
pub fn get_investor_investments_paged(
    env: Env,
    investor: Address,
    status_filter: Option<InvestmentStatus>,
    cursor: Option<String>,
    limit: u32,
) -> Result<CursorBytes32Page, QuickLendXError>
```

**Parameters:**

- `investor`: Address of the investor
- `status_filter`: Optional investment status filter
- `cursor`: `None` for the first page; otherwise pass the previous `next_cursor`
- `limit`: Maximum number of results to return

**Returns:** `CursorBytes32Page` containing ordered investment IDs, count,
`has_more`, and an optional `next_cursor`. The cursor is bound to the investor,
filter, and current matching result set.

**Example:**

```rust
// Get the first page of active investments for an investor
let active_investments = contract.get_investor_investments_paged(
    &env,
    investor_addr,
    Some(InvestmentStatus::Active),
    None,
    50
);
```

##### `get_available_invoices_paged`

Retrieves available (verified) invoices with pagination and optional filters.

```rust
pub fn get_available_invoices_paged(
    env: Env,
    min_amount: Option<i128>,
    max_amount: Option<i128>,
    category_filter: Option<InvoiceCategory>,
    offset: u32,
    limit: u32,
) -> Vec<BytesN<32>>
```

**Parameters:**

- `min_amount`: Optional minimum invoice amount filter
- `max_amount`: Optional maximum invoice amount filter
- `category_filter`: Optional category filter
- `offset`: Starting index for pagination
- `limit`: Maximum number of results to return

**Returns:** Vector of invoice IDs

**Example:**

```rust
// Get service invoices between $100 and $1000
let invoices = contract.get_available_invoices_paged(
    &env,
    Some(10000),  // $100.00 minimum
    Some(100000), // $1000.00 maximum
    Some(InvoiceCategory::Services),
    0,
    20
);
```

##### `get_bid_history_paged`

Retrieves bid history for an invoice with pagination and optional status filtering.

```rust
pub fn get_bid_history_paged(
    env: Env,
    invoice_id: BytesN<32>,
    status_filter: Option<BidStatus>,
    offset: u32,
    limit: u32,
) -> Vec<Bid>
```

**Parameters:**

- `invoice_id`: ID of the invoice
- `status_filter`: Optional bid status filter
- `offset`: Starting index for pagination
- `limit`: Maximum number of results to return

**Returns:** Vector of Bid objects

**Example:**

```rust
// Get all accepted bids for an invoice
let accepted_bids = contract.get_bid_history_paged(
    &env,
    invoice_id,
    Some(BidStatus::Accepted),
    0,
    10
);
```

##### `get_investor_bids_paged`

Retrieves bid history for an investor with pagination and optional status filtering.

```rust
pub fn get_investor_bids_paged(
    env: Env,
    investor: Address,
    status_filter: Option<BidStatus>,
    offset: u32,
    limit: u32,
) -> Vec<Bid>
```

**Parameters:**

- `investor`: Address of the investor
- `status_filter`: Optional bid status filter
- `offset`: Starting index for pagination
- `limit`: Maximum number of results to return

**Returns:** Vector of Bid objects

**Example:**

```rust
// Get investor's placed bids
let placed_bids = contract.get_investor_bids_paged(
    &env,
    investor_addr,
    Some(BidStatus::Placed),
    0,
    25
);
```

**Pagination Notes:**

- All paginated functions use overflow-safe arithmetic (`saturating_add`, `min`)
- Offset beyond data length returns empty results (no error)
- Limit of 0 returns empty results
- Filters are applied before pagination for accurate results

#### Audit & Backup

##### `get_audit_trail`

Retrieves audit trail for an invoice.

```rust
pub fn get_invoice_audit_trail(env: Env, invoice_id: BytesN<32>) -> Vec<BytesN<32>>
```

##### `create_backup`

Creates a backup of contract data.

```rust
pub fn create_backup(env: Env, description: String) -> Result<BytesN<32>, QuickLendXError>
```

### Data Structures

#### Invoice

```rust
pub struct Invoice {
    pub id: BytesN<32>,
    pub business: Address,
    pub amount: i128,
    pub currency: Address,
    pub due_date: u64,
    pub description: String,
    pub category: InvoiceCategory,
    pub tags: Vec<String>,
    pub status: InvoiceStatus,
    pub created_at: u64,
    pub updated_at: u64,
}
```

#### Bid

```rust
pub struct Bid {
    pub id: BytesN<32>,
    pub investor: Address,
    pub invoice_id: BytesN<32>,
    pub bid_amount: i128,
    pub expected_return: i128,
    pub status: BidStatus,
    pub created_at: u64,
}
```

## 💻 Code Examples

### Complete Invoice Lifecycle

```rust
use soroban_sdk::{Address, String, Vec, vec, BytesN};

// 1. Business submits KYC
contract.submit_kyc_application(
    &env,
    business_addr,
    String::from_str(&env, "{\"name\":\"Acme Corp\",\"tax_id\":\"123456789\"}")
)?;

// 2. Admin verifies business
contract.verify_business(&env, admin_addr, business_addr)?;

// 3. Business creates invoice
let invoice_id = contract.store_invoice(
    &env,
    business_addr,
    50000, // $500.00
    usdc_addr,
    1735689600,
    String::from_str(&env, "Software development services"),
    InvoiceCategory::Services,
    vec![&env, String::from_str(&env, "software"), String::from_str(&env, "development")]
)?;

// 4. Investor places bid
let bid_id = contract.place_bid(
    &env,
    investor_addr,
    invoice_id,
    48000, // $480.00 bid
    52000  // $520.00 expected return
)?;

// 5. Business accepts bid
contract.accept_bid(&env, invoice_id, bid_id)?;

// 6. Invoice gets verified
contract.verify_invoice(&env, invoice_id)?;

// 7. Release escrow to investor
contract.release_escrow_funds(&env, invoice_id)?;
```

### Query Examples

```rust
// Get all invoices for a business
let business_invoices = contract.get_business_invoices(&env, business_addr);

// Get invoices by status
let pending_invoices = contract.get_invoices_by_status(&env, InvoiceStatus::Pending);

// Get invoices with rating above threshold
let high_rated_invoices = contract.get_invoices_with_rating_above(&env, 4);

// Get audit trail
let audit_trail = contract.get_invoice_audit_trail(&env, invoice_id);

// Query audit logs
let filter = AuditQueryFilter {
    operation: Some(AuditOperation::InvoiceCreated),
    actor: Some(business_addr),
    start_time: Some(1640995200), // Jan 1, 2022
    end_time: Some(1672531200),   // Jan 1, 2023
};
let audit_logs = contract.query_audit_logs(&env, filter, 100);

// Paginated queries for large datasets
// Get first page of business invoices (10 per page)
let page1 = contract.get_business_invoices_paged(
    &env,
    business_addr,
    None, // all statuses
    None, // first page
    10    // limit
);

// Get second page
let page2 = contract.get_business_invoices_paged(
    &env,
    business_addr,
    None,
    page1.next_cursor,
    10    // limit
);

// Get available invoices with filters
let filtered_invoices = contract.get_available_invoices_paged(
    &env,
    Some(5000),   // min $50.00
    Some(50000),  // max $500.00
    Some(InvoiceCategory::Services),
    0,
    20
);

// Get investor's active investments
let active_investments = contract.get_investor_investments_paged(
    &env,
    investor_addr,
    Some(InvestmentStatus::Active),
    0,
    50
);

// Get bid history for an invoice
let bids = contract.get_bid_history_paged(
    &env,
    invoice_id,
    Some(BidStatus::Placed),
    0,
    25
);
```

Query limit safety:

- Public query endpoints with pagination/limits enforce `MAX_QUERY_LIMIT = 50`.
- Effective limit is always `min(limit, 50)` for `query_audit_logs`, `query_analytics_data`,
  `get_business_invoices_paged`, `get_investor_investments_paged`,
  `get_available_invoices_paged`, `get_bid_history_paged`, and `get_investor_bids_paged`.

### Error Handling

```rust
use crate::errors::QuickLendXError;

match contract.store_invoice(&env, business, amount, currency, due_date, description, category, tags) {
    Ok(invoice_id) => {
        println!("Invoice created successfully: {:?}", invoice_id);
    }
    Err(QuickLendXError::InvalidAmount) => {
        println!("Error: Invalid invoice amount");
    }
    Err(QuickLendXError::InvoiceDueDateInvalid) => {
        println!("Error: Due date must be in the future");
    }
    Err(QuickLendXError::InvalidDescription) => {
        println!("Error: Description cannot be empty");
    }
    Err(e) => {
        println!("Unexpected error: {:?}", e);
    }
}
```

## 🚀 Deployment Guide

### Local Development

1. **Set up Soroban Local Network**

```bash
# Start local network
stellar-cli network start

# Create test accounts
stellar-cli account create --name business
stellar-cli account create --name investor
stellar-cli account create --name admin
```

2. **Deploy Contract**

```bash
# Build contract
cargo build --target wasm32-unknown-unknown --release

# Deploy to local network
stellar-cli contract deploy \
    --wasm target/wasm32-unknown-unknown/release/quicklendx_contracts.wasm \
    --source admin
```

3. **Initialize Contract**

```bash
# Initialize protocol (admin signs; sets admin, treasury, fee and limits atomically)
stellar-cli contract invoke \
    --id <CONTRACT_ID> \
    --source admin \
    -- initialize \
    --params '{"admin":"<ADMIN_ADDRESS>","treasury":"<TREASURY_ADDRESS>","fee_bps":200,"min_invoice_amount":"1000000","max_due_date_days":365,"grace_period_seconds":604800,"initial_currencies":[],"corridors":[],"backfill_max_batch_size":100}'
```

### Testnet Deployment

1. **Configure Testnet**

```bash
# Set testnet configuration
stellar-cli network testnet

# Fund test accounts
stellar-cli account fund --source <YOUR_ACCOUNT>
```

2. **Deploy to Testnet**

```bash
# Deploy contract
stellar-cli contract deploy \
    --wasm target/wasm32-unknown-unknown/release/quicklendx_contracts.wasm \
    --source <YOUR_ACCOUNT> \
    --network testnet
```

### Mainnet Deployment

⚠️ **CRITICAL**: Mainnet deployment requires thorough testing, security audits, and proper configuration.

#### Pre-Deployment Checklist

- [ ] All unit tests passing (`cargo test`)
- [ ] Integration tests completed
- [ ] Security audit completed by third-party auditors
- [ ] Gas optimization verified
- [ ] Contract size within limits
- [ ] Admin keys secured and backed up
- [ ] Emergency procedures documented
- [ ] Monitoring and alerting configured
- [ ] Documentation updated
- [ ] Team trained on contract operations

#### Contract size budget

The release build is tuned for minimal WASM size (`opt-level = "z"`, LTO, strip,
`codegen-units = 1`). The contract **must** stay within the current enforced
size budget of **655 360 B (640 KiB)** (with a long-term target to reduce back
to **256 KiB**).

##### Three-tier size classification

| Tier        | Range                            | Behaviour                                                                   |
| ----------- | -------------------------------- | --------------------------------------------------------------------------- |
| **OK**      | 0 – 589 824 B (≤ 90 % of budget) | Green – no action needed.                                                   |
| **Warning** | 589 825 – 655 360 B (90 – 100 %) | Yellow – plan a reduction effort; CI prints a diagnostic but does not fail. |
| **Over**    | > 655 360 B (> 640 KiB)          | Red – CI **fails**; artifact exceeds the enforced size budget.              |

##### Regression detection

In addition to the hard budget, CI compares the current build against a recorded
**baseline** (last known good size). If the artifact grows by more than **10 %**
relative to the baseline, CI fails even if the hard budget is not yet broken.
This catches incremental drift before it becomes a problem.

| Constant            | Value                     | Location                                                                                           |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------- |
| Hard budget (opt.)  | 655 360 B (640 KiB)       | `tests/wasm_build_size_budget.rs`, `scripts/check-wasm-size.sh`, `scripts/wasm-size-baseline.toml` |
| Raw fallback budget | 655 360 B (640 KiB)       | `tests/wasm_build_size_budget.rs` – used when `wasm-opt` absent (e.g. Windows local builds)        |
| Warning zone        | 589 824 B (90 %)          | `tests/wasm_build_size_budget.rs`, `scripts/check-wasm-size.sh`                                    |
| Regression baseline | 558 732 B (last recorded) | `tests/wasm_build_size_budget.rs`, `scripts/check-wasm-size.sh`, `scripts/wasm-size-baseline.toml` |
| Regression margin   | 10 %                      | `tests/wasm_build_size_budget.rs`, `scripts/check-wasm-size.sh`, `scripts/wasm-size-baseline.toml` |

##### Update procedure after a legitimate size increase

When adding features that intentionally grow the binary, update all three
locations in the **same PR** that introduces the growth:

```bash
# 1. Build and note the optimised size
cd quicklendx-contracts
./scripts/check-wasm-size.sh   # prints "WASM size: <N> bytes"

# 2. Update the baseline (replace 558732 with the new value)
#    a. tests/wasm_build_size_budget.rs  → WASM_SIZE_BASELINE_BYTES
#    b. scripts/check-wasm-size.sh       → BASELINE_BYTES
#    c. scripts/wasm-size-baseline.toml  → [baseline].bytes and recorded
```

##### Local enforcement (recommended before every push)

```bash
# Shell script – also used by CI
./scripts/check-wasm-size.sh

# Rust integration tests – also run in CI
cargo test --test wasm_build_size_budget
```

Both enforce all three tiers. The shell script uses `stellar contract build`
when the Stellar CLI is available, otherwise falls back to
`cargo build --target wasm32-unknown-unknown --release`. Either path runs
`wasm-opt -Oz` if the `binaryen` package is installed
(`brew install binaryen` / `apt install binaryen`).

Test-only code is excluded from the release artifact via `#[cfg(test)]`; the
regression tests verify this by building without the `testutils` feature.

##### Size reduction tips

- Use `stellar contract build` (produces `wasm32v1-none` binaries, typically 5–15 % smaller than `wasm32-unknown-unknown`).
- Install `wasm-opt` (`brew install binaryen`) and run the script — it applies `-Oz` post-compilation.
- Keep test helpers behind `#[cfg(test)]`; avoid `#[cfg(not(test))]` guards on large data.
- Audit `soroban-sdk` feature flags: enabling only `alloc` (not `testutils`) keeps the footprint minimal in release.
- Prefer `#[contracttype]` enums over large `String`/`Bytes` payloads for on-chain data.

#### Production Deployment Steps

1. **Final Build**

```bash
# Optimized production build (uses stellar contract build → wasm32v1-none)
stellar contract build

# Verify contract size (must be under budget)
ls -lh target/wasm32v1-none/release/quicklendx_contracts.wasm
```

2. **Deploy to Mainnet**

```bash
stellar-cli contract deploy \
    --wasm target/wasm32-unknown-unknown/release/quicklendx_contracts.wasm \
    --source <DEPLOYER_ACCOUNT> \
    --network mainnet
```

3. **Initialize Contract**

```bash
# Set admin (CRITICAL - do this immediately)
stellar-cli contract invoke \
    --id <CONTRACT_ID> \
    --source <ADMIN_ACCOUNT> \
    --network mainnet \
    -- set_admin \
    --admin <ADMIN_ADDRESS>

# Initialize fee system
stellar-cli contract invoke \
    --id <CONTRACT_ID> \
    --source <ADMIN_ACCOUNT> \
    --network mainnet \
    -- initialize_fee_system \
    --admin <ADMIN_ADDRESS>
```

4. **Verify Deployment**

```bash
# Verify admin is set
stellar-cli contract invoke \
    --id <CONTRACT_ID> \
    --network mainnet \
    -- get_admin

# Check contract version/status
stellar-cli contract invoke \
    --id <CONTRACT_ID> \
    --network mainnet \
    -- get_total_invoice_count
```

### Environment Configuration

Create a `.env` file for your deployment:

```bash
# Network Configuration
NETWORK=testnet
CONTRACT_ID=your_contract_id_here

# Account Configuration
ADMIN_ADDRESS=your_admin_address
BUSINESS_ADDRESS=your_business_address
INVESTOR_ADDRESS=your_investor_address

# Token Addresses
USDC_TOKEN_ADDRESS=your_usdc_token_address
```

## 🔧 Troubleshooting

### Common Issues

#### Build Errors

**Error**: `error: linking with `cc` failed`

```bash
# Solution: Install build tools
sudo apt-get install build-essential  # Ubuntu/Debian
xcode-select --install                 # macOS
```

**Error**: `error: could not find `soroban-sdk``

```bash
# Solution: Update dependencies
cargo update
cargo clean
cargo build
```

#### Runtime Errors

**Error**: `QuickLendXError::InvalidAmount`

- **Cause**: Invoice amount is zero or negative
- **Solution**: Ensure amount > 0

**Error**: `QuickLendXError::InvoiceDueDateInvalid`

- **Cause**: Due date is in the past
- **Solution**: Use future timestamp

**Error**: `QuickLendXError::Unauthorized`

- **Cause**: Caller doesn't have required permissions
- **Solution**: Check caller address and permissions

#### Network Issues

**Error**: `Failed to connect to network`

```bash
# Check network status
stellar-cli network status

# Restart local network
stellar-cli network stop
stellar-cli network start
```

### Debug Mode

Enable debug logging:

```bash
# Build with debug assertions
cargo build --profile release-with-logs

# Run tests with verbose output
RUST_LOG=debug cargo test -- --nocapture
```

### Performance Optimization

1. **Gas Optimization**
   - Use efficient data structures
   - Minimize storage operations
   - Batch operations when possible

2. **Memory Management**
   - Avoid unnecessary allocations
   - Use references where possible
   - Clean up temporary data

## 🔒 Production Security

### Security Best Practices

1. **Input Validation**
   - Always validate user inputs before processing
   - Check for overflow/underflow conditions
   - Sanitize string inputs and enforce length limits
   - Validate addresses and amounts

2. **Access Control**
   - Implement proper authorization checks on all sensitive functions
   - Use role-based access control (admin, business, investor)
   - Validate caller permissions using `require_auth()`
   - Never trust external inputs

3. **Error Handling**
   - Provide meaningful error messages for debugging
   - Don't expose sensitive information in errors
   - Handle edge cases gracefully
   - Use custom error types for better error handling

4. **Audit & Monitoring**
   - Emit events for all critical operations
   - Maintain comprehensive audit trails
   - Monitor contract state changes
   - Set up alerts for suspicious activities

### Production Checklist

- ✅ All functions have proper access control
- ✅ Input validation on all user-facing functions
- ✅ Overflow/underflow protection
- ✅ Reentrancy protection (where applicable)
- ✅ Event emission for all state changes
- ✅ Comprehensive error handling
- ✅ Gas optimization verified
- ✅ Security audit completed

### Code Quality

1. **Documentation**
   - Document all public functions
   - Include parameter descriptions
   - Provide usage examples

2. **Testing**
   - Write comprehensive unit tests
   - Test edge cases and error conditions
   - **Minimum 95% test coverage** (enforced in CI when tests are enabled; run `cargo llvm-cov --lib` to check locally)

3. **Code Organization**
   - Separate concerns into modules
   - Use consistent naming conventions
   - Keep functions focused and small

### Gas Optimization

1. **Storage**
   - Minimize storage operations
   - Use efficient data structures
   - Batch storage updates

2. **Computation**
   - Avoid expensive operations in loops
   - Use efficient algorithms
   - Cache frequently accessed data

### Testing Strategy

1. **Unit Tests**
   - Test individual functions
   - Mock dependencies
   - Test error conditions

2. **Integration Tests**
   - Test complete workflows
   - Test module interactions
   - Test real-world scenarios

3. **Property Tests**
   - Test invariants
   - Test edge cases
   - Test performance characteristics

4. **Fuzz Tests** 🔬
   - Property-based testing for critical paths
   - Tests invoice creation, bid placement, and settlement
   - Validates input ranges, boundary conditions, and arithmetic safety
   - See [FUZZ_TESTING.md](FUZZ_TESTING.md) for details
   - Run with: `cargo test fuzz_`
   - Extended testing: `PROPTEST_CASES=1000 cargo test fuzz_`

### Security Testing

The protocol includes comprehensive fuzz testing for critical operations:

- **Invoice Creation**: Tests valid ranges of amount, due_date, description length
- **Bid Placement**: Tests bid_amount and expected_return validation
- **Settlement**: Tests payment_amount handling and state transitions
- **Arithmetic Safety**: Tests for overflow/underflow in calculations

See [SECURITY_ANALYSIS.md](SECURITY_ANALYSIS.md) for detailed security analysis.
Review the [contract security guide](../docs/contracts/security.md), [access-control reference](../docs/contracts/access-control.md), and repository [security analysis](SECURITY_ANALYSIS.md) before changing privileged or value-moving flows.

Tests for auth-gated calls should enable `env.mock_all_auths()` before the first contract interaction. This test-only helper does not bypass business-logic checks or change production authorization.

## 📚 Documentation

Additional documentation is available in the `docs/` directory:

- **[Regulatory Compliance Hook](../docs/contracts/regulatory.md)**: Reserved compliance seam — how `require_regulatory_ok` is wired into invoice and bid flows.
- **[Decimal Handling](docs/decimal-handling.md)**: How the contract handles different token decimal places (USDC, DAI, XLM, etc.) and how integrators should convert amounts
- **[Protocol Limits](PROTOCOL_LIMITS_README.md)**: Protocol-wide limits and configuration
- **[Admin Operations](docs/admin-dry-run.md)**: Admin function dry-run previews
- **[Bid Lifecycle](docs/bid-lifecycle.md)**: Complete bid state machine and transitions
- **[Bid Ranking](../docs/BID_RANKING.md)**: Deterministic ordering function — tier-by-tier tie-breaker logic, invariants, and contributor workflow.
- **[Escrow Invariants](docs/escrow-invariants.md)**: Escrow state guarantees and safety properties
- **[Investment Lifecycle](docs/investment-lifecycle.md)**: Investment states and transitions
- **[Settlement & Fund Distribution](../docs/SETTLEMENT.md)**: How invoice settlement splits funds across investors, treasury, and the platform.
- **[Settlement & Dispute Interaction](docs/settlement-dispute-interaction.md)**: How settlements interact with disputes
- **[Invoice Search](docs/invoice-search-ranking.md)**: Invoice search and ranking algorithms
- **[Insurance Stacking](docs/insurance-stacking.md)**: Multiple insurance providers per investment
- **[Notifications Idempotency](docs/notifications-idempotency.md)**: Notification delivery guarantees
- **[Storage TTL Policy](docs/storage-ttl-policy.md)**: Storage lifetime management
- **[Storage TTL Map](../docs/STORAGE_TTL.md)**: Detailed mapping of each contract storage key to its bump amount
- **[Rounding Strategy](Rounding.md)**: Explanation of half‑up vs. banker rounding used in financial calculations.
- **[Protocol Health](docs/protocol-health.md)**: Health check endpoints and monitoring
- **[Error Catalog](docs/error-catalog.md)**: Complete error reference

## 🧪 Test Harness Authorization Guide

### Overview

Soroban's `require_auth()` enforces that the address passed to a contract function
has cryptographically signed the transaction. In the test environment this is
simulated with `env.mock_all_auths()`, which tells the host to accept every
authorization check without a real signature. **This does not weaken production
security** — `mock_all_auths()` is only available under the `testutils` feature
flag and has no effect in deployed WASM.

### Running tests

The test suite uses `env.mock_all_auths()` from the `soroban-sdk` `testutils`
feature to satisfy `require_auth()` calls without real signatures.
**This does not affect production security** — `mock_all_auths()` is compiled
only under `#[cfg(test)]` and has no effect in deployed WASM.

#### Commands

```bash
# Unit tests (fast, no integration harness)
cargo test --lib

# A single integration test suite by name
cargo test --test <test_name>

# All tests including feature-gated suites
cargo test --features legacy-tests

# Property / fuzz-style tests (requires proptest)
cargo test --features fuzz-tests

# Tests with structured diagnostic logging
cargo test --features diagnostics

# Verbose output (useful for debugging failures)
RUST_LOG=debug cargo test --lib -- --nocapture
```

#### `mock_all_auths()` rules

| Rule | Reason |
|------|--------|
| Call `env.mock_all_auths()` **before** `env.register(...)` or any client call | The mock must be active before the first host call |
| Always call `set_admin` before any admin-only operation | `require_admin` checks the stored admin address, not just auth |
| KYC-verify businesses and investors before `upload_invoice` / `place_bid` | Production code enforces KYC independently of auth |
| For tests that exercise investor bid flows, register a real token and mint/approve | `place_bid` / `accept_bid` perform token transfers |
| `mock_all_auths()` does **not** bypass business-logic checks | Role checks (`NotAdmin`, `BusinessNotVerified`, `DisputeNotAuthorized`) still fire |

### Existing test helpers

The following public helpers in `src/test.rs` encapsulate the correct setup
pattern and should be reused in new tests:

```rust
// Sets up env + contract + admin (calls mock_all_auths internally)
pub fn setup_env() -> (Env, QuickLendXContractClient<'static>, Address, Address);

// KYC-verifies a new business address
pub fn setup_verified_business(env, client, admin) -> Address;

// KYC-verifies a new investor address with a given limit
pub fn setup_verified_investor(env, client, limit) -> Address;

// Registers a Stellar asset contract, mints tokens, and approves the contract
pub fn setup_token(env, business, investor, contract_id) -> Address;

// Creates a fully funded invoice (business + investor + token + bid + accept)
pub fn create_funded_invoice(env, client, admin)
    -> (BytesN<32>, Address, Address, Address, Address);
```

### Security invariants preserved

- `require_auth()` calls in production code are **unchanged**.
- `mock_all_auths()` is **only** compiled under `#[cfg(test)]` via the
  `soroban-sdk` `testutils` feature — it cannot appear in deployed WASM.
- Role checks (`AdminStorage::require_admin`, KYC guards, ownership checks) are
  **not** bypassed by `mock_all_auths()` and continue to be exercised by the
  tests.
- Tests that verify *rejection* of unauthorized actors (e.g.
  `test_unauthorized_dispute_creation`) still use `try_create_dispute` and
  assert `is_err()` — the business-logic authorization error is returned
  regardless of `mock_all_auths()`.



## ⚙️ Protocol Limits

All configurable numeric limits live in a single `ProtocolLimits` struct stored
in instance storage.  Use `get_protocol_limits()` to read the current values.

### Setting limits

| Entrypoint | What it sets | Notes |
|-----------|-------------|-------|
| `set_protocol_limits_full(admin, min_invoice_amount, min_bid_amount, min_bid_bps, max_due_date_days, grace_period_seconds, max_invoices_per_business)` | All 6 limits | **Preferred** for full control |
| `set_protocol_limits(admin, min_invoice_amount, max_due_date_days, grace_period_seconds)` | Invoice horizon limits only | Preserves current bid limits |
| `update_protocol_limits(admin, …)` | Same as above | Alias |
| `update_limits_max_invoices(admin, …, max_invoices_per_business)` | Invoice horizon + business cap | Preserves bid limits |

Default constants (defined in `src/protocol_limits.rs`):

| Constant | Value |
|---------|-------|
| `DEFAULT_MIN_BID_AMOUNT` | `10` |
| `DEFAULT_MIN_BID_BPS` | `100` (1 %) |
| `DEFAULT_MAX_INVOICES_PER_BUSINESS` | `100` |
## Test Harness Authorization

For test setup patterns and shared helpers, see the [contracts contributor guide](../docs/contracts/contributor-guide.md).

## Protocol Limits

See the [protocol limits reference](docs/contracts/limits.md) for configurable limits, defaults, and admin entrypoints.

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guide](CONTRIBUTING.md) for details.

### Development Workflow

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests
5. Update documentation
6. Submit a pull request

### Code Review Process

1. Automated checks must pass
2. Code review by maintainers
3. Security review for critical changes
4. Documentation updates required

## 📄 License

This project is licensed under the MIT License.

## 🆘 Support

- **Documentation**: [docs.quicklendx.com](https://docs.quicklendx.com)
- **Discord**: [Join our community](https://discord.gg/quicklendx)
- **GitHub Issues**: [Report bugs](https://github.com/your-org/quicklendx-protocol/issues)
- **Email**: support@quicklendx.com

## 🔗 Links

- [Contract Emergency Response Runbook](../docs/EMERGENCY_RESPONSE.md)
- [Token Decimals — how non-standard decimals are handled internally](../docs/contracts/token-decimals.md)
- [Stellar Documentation](https://developers.stellar.org/)
- [Soroban Documentation](https://soroban.stellar.org/)
- [Rust Documentation](https://doc.rust-lang.org/)
- [QuickLendX Website](https://quicklendx.com)

---

**Built with ❤️ on Stellar's Soroban platform**

## Windows Development Notes

### Testing on Windows
Due to mingw linker limitations on Windows, you may encounter "export ordinal too large" errors when running tests that require the `cdylib` crate type. 

**Workaround for Windows testing:**
1. Temporarily change `Cargo.toml` crate-type to `["rlib"]` for local testing
2. Run `cargo test --lib` 
3. Restore `["rlib", "cdylib"]` before committing

**Production WASM builds work fine in CI (Linux environment).**

### Toolchain
- Uses `stable` Rust toolchain 
- Local Windows development uses GNU toolchain (`stable-x86_64-pc-windows-gnu`)
- Set with: `rustup override set stable-x86_64-pc-windows-gnu` in the contracts directory
