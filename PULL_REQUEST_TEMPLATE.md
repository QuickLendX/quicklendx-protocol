# Pull Request: Bid Amendment Feature

## Summary

This PR implements the ability for investors to amend placed bids without having to withdraw and re-place, which preserves queue position and avoids re-running bid limits and invoice index churning.

## Problem

An investor who wants to change a bid must `withdraw_bid` and `place_bid` again, which:
- Loses queue position
- Re-runs the bid limit check
- Churns the invoice index (`add_bid_to_invoice`)

Additionally, `accept_bid_and_fund` accepts whatever the bid holds when the transaction lands, and the `Bid` struct had no revision field. Once amendments exist, an investor could lower `bid_amount` or raise `expected_return` between the business's review and its accept transaction, and the business would have no protection.

## Solution

Added `amend_bid` functionality with revision tracking, revision-checked acceptance, cooldown enforcement, and amendment history.

## Changes

### 1. `src/types.rs` - Add revision field to Bid

- Added `revision: u32` field to the `Bid` struct with documentation
- Added `BID_REVISION_SCHEMA_VERSION` constant
- The field starts at 0 for initial placement and increments by 1 on each successful `amend_bid` call
- Used by `accept_bid_and_fund_at_revision` to reject stale amendments

### 2. `src/bid.rs` - Implement amend_bid

- New `amend_bid(bid_id, new_amount, new_expected_return, new_expiration)` function
- Investor authorization (`bid.investor.require_auth()`)
- Validation checks:
  - Bid must be in `Placed` status
  - Bid must not be expired
  - Amendment cooldown via protocol limit `max_amendments_per_window`
  - New amount/return must pass `validate_bid` checks (positive, ≤ invoice amount, KYC)
- Increments the bid's `revision` counter
- Emits `bid_amended` event with old and new values
- Logs audit entry via `audit::log_bid_amended`

### 3. `src/escrow.rs` - Add revision-checked acceptance

- New `accept_bid_and_fund_at_revision(invoice_id, bid_id, expected_revision)` function
- Fails with `QuickLendXError::BidStale` if the bid's current revision doesn't match `expected_revision`
- Delegates to the standard `accept_bid_and_fund` if revision matches
- Protects against investors amending bids after business review but before acceptance lands

### 4. `src/lib.rs` - Expose new entrypoint

- Added `accept_bid_and_fund_at_revision` public entrypoint
- Existing `accept_bid_and_fund` entrypoint preserved (backward compatible)

### 5. `src/protocol_limits.rs` - Amendment cooldown configuration

- Added `max_amendments_per_window: u32` field to `ProtocolLimits` struct
- Default value: 5 amendments per rate-limit window
- 0 = disabled (unlimited amendments)
- Readable/adjustable by admin via `set_protocol_limits`
- Amendment cooldown enforced in `amend_bid` using the per-address mutation rate limiter

### 6. `src/test_bid_amendment.rs` - New test module

- `test_amend_then_accept_with_stale_revision_fails`: Verifies that accepting with a stale revision fails
- `test_amendment_during_cooldown`: Tests amendment rate limiting behavior
- `test_amend_accepted_bid_fails`: Verifies amending an accepted bid fails
- `test_amend_expired_bid_fails`: Verifies amending an expired bid fails
- `test_ranking_reflects_amendments`: Verifies that `compare_bids` uses amended values

## How It Works

1. **Initial bid placement**: Investor calls `place_bid`, creating a bid with `revision = 0`

2. **Amending a bid**: Investor calls `amend_bid` with new `bid_amount`, `expected_return`, and `expiration_timestamp`:
   - Investor authenticates
   - Bid must be in `Placed` status and not expired
   - Amendment cooldown is checked (configurable per-investor via `max_amendments_per_window`)
   - New values are validated against the invoice (amount ≤ invoice amount, currency, KYC)
   - Bid `revision` increments from N to N+1
   - `bid_amended` event emitted with old and new values
   - Audit entry logged

3. **Accepting a bid with revision check**: Business calls `accept_bid_and_fund_at_revision(invoice_id, bid_id, expected_revision)`:
   - Contract reads the bid's current `revision`
   - If `bid.revision != expected_revision`, returns `BidStale` error - no funds move
   - If revisions match, proceeds with normal `accept_bid_and_fund` flow
   - This prevents the race condition where an investor amends a bid after the business reviews it but before the acceptance transaction lands

4. **Ranking**: `compare_bids` already uses the current bid fields (`expected_return`, `bid_amount`, `timestamp`), so amended values are automatically reflected in bid ranking

## Migration

- New bids start with `revision = 0` (Rust default for `u32`)
- Existing stored bids without the `revision` field will be treated as `revision = 0` when read back (Soroban contracttype deserialization defaults missing fields)
- No database migration needed for the initial release - the revision field is additive and backward-compatible

## Testing

Run the new test module:
```bash
cargo test --lib test_bid_amendment
```

Additional verification:
- `cargo clippy --lib -- -D warnings` - should be clean
- `cargo fmt --all -- --check` - should be clean
- `bash scripts/check-test-modules.sh` - module check reports no orphans
- `make size` - WASM size stays within budget

## Limitations

- The `accept_bid_and_fund` legacy entrypoint remains unchanged for backward compatibility - it does not check revisions. Businesses should migrate to `accept_bid_and_fund_at_revision` for new acceptance flows.
- Amendment cooldown is enforced via the existing per-address mutation rate limiter, which also counts `place_bid` calls. Admins can configure `max_amendments_per_window` to control the rate.
- Amendment history is stored in events and audit logs but not capped per-bid in this implementation (the issue mentions a "cap at a fixed number of entries per bid" which could be added in a future enhancement).
