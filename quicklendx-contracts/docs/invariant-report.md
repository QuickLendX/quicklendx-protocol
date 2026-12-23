# Invariant Self-Check Report Developer Guide

This document covers the admin-callable invariant endpoints that provide structured diagnostics for cross-module invariant health.

## Overview

`invariant_self_check` aggregates the checks into one read-only heartbeat for small books. The `invariant_check_page` endpoint runs one named check over a bounded page and returns an opaque continuation cursor. Both endpoints are admin-gated.

## Paged operator loop

1. For an upgraded deployment, migrate the legacy indexes before starting checks. Read the legacy invoice IDs, active-investment IDs, and whitelisted currencies off-chain and submit batches of at most `MAX_INVARIANT_PAGE` of each to `backfill_invariant_indexes`. Pass the full expected counts on every call. Set `complete` only on the final batch; the contract checks that all three segmented counts match those totals. Fresh deployments build the segmented indexes as records are written.
2. Choose an `InvariantId` and call `invariant_check_page(admin, check, None, limit)`, where `limit` is no greater than `MAX_INVARIANT_PAGE`.
3. Save and pass each returned `next_cursor` back with the same `check` until the cursor is `None`. Discard a run and restart from `None` if a page returns `UnstableCursor`.
4. Treat `passed_so_far == false` as a detected failure. A `true` result with a continuation cursor is only a verified prefix, not a completed check.

The page runner reads segmented invoice, active-investment, currency, and bid indexes; it does not materialize those whole indexes. View-only reads do not extend persistent TTLs. Run progress and cross-page sums are kept in temporary storage under a run-specific key and removed when the check completes. They are diagnostic scratch state, not protocol state.

`invariant_self_check` returns rows whose evidence starts with `incomplete: use paged checks` when the legacy index backfill is not complete, or when the invoice/currency scan exceeds the heartbeat bound. Such a row is not a detected invariant failure; operators should run the paged endpoint.

## Invariant Checks

1. **`no_orphan_investments`**: Every entry in the active-investment index must carry `InvestmentStatus::Active`.
2. **`audit_chain_integrity`**: Every invoice's audit trail must hash-chain validate without missing or tampered entries.
3. **`solvency`**: Active principals must be positive, and funded amounts must not exceed face values.
4. **`storage_index_coherence`**: Every invoice must belong to exactly one status index corresponding to its actual record status.
5. **`sum_investments_le_sum_invoices`**: The sum of all active investments must be less than or equal to the sum of all invoice face values.
6. **`escrow_uniqueness`**: Every invoice ID has at most one associated escrow mapping, and any present escrow correctly references its invoice ID.
7. **`settlement_accounting_identity`**: For every settled (`Paid`) invoice, the recalculated platform fee and investor return must sum exactly to `total_paid` (`investor_return + platform_fee == total_paid`).
8. **`settlement_total_invariant`**: Total settlement equals total bid principal plus total profit across Paid invoices.
9. **`bid_withdrawal_refund_accounting`**: Accepted and refunded bid records agree with their invoice, escrow, and investment records.
10. **`held_reserve_matches_escrows`**: Per-currency held reserves equal the sum of Held escrows.

`invariant_self_check` runs these checks together only when the indexed invoice,
active-investment, and bid counts are at most 1,000 and the currency count is at
most 100. Otherwise it returns `passed == true` rows with
`incomplete: use paged checks` evidence. This means no violation was detected;
the report is not a completed audit.

## Paging and Scan Cost

Each paged call reads at most `limit` indexed records, with `limit` capped at
`MAX_INVARIANT_PAGE`. Aggregate checks persist their running totals and stage in
temporary run state; the cursor is bound to that state and the index generation.
If relevant state changes between pages, restart the check from a `None` cursor.
The total work for a complete check remains linear, but each individual call is
bounded independently of book size.

> [!WARNING]
> Checks are admin-only and intended for audits or incident triage, not hot paths.
> Temporary aggregate state is diagnostic scratch data and is not protocol state.
