# Revolving Credit Lines

Investor-provided revolving credit lines let a business fund Verified invoices
from a pre-approved facility without placing or accepting a bid. A draw creates
the same escrow, investment, origination-fee handling, events and accounting as
`accept_bid_and_fund`, at the facility's rate. Settlement restores the drawn
capacity; default keeps it locked.

## Data model

`CreditLine` is stored in persistent contract storage and indexed by both the
business and the investor:

| Field | Description |
| --- | --- |
| `line_id` | Unique 32-byte facility identifier |
| `investor` | Investor providing the funding capacity |
| `business` | Business allowed to draw |
| `currency` | Token contract address funded by the facility |
| `limit` | Maximum aggregate outstanding principal |
| `outstanding` | Drawn principal not yet settled |
| `rate_bps` | Facility return rate in basis points |
| `max_tenor_secs` | Maximum accepted `due_date - now` at draw time |
| `expires_at` | Unix timestamp after which draws are rejected |
| `status` | `CreditLineStatus::{Open, Frozen, Closed}` |
| `created_at` | Unix timestamp when the facility was opened |

`CreditLineStatus` transitions:

- `Open -> Frozen` via `freeze_credit_line`
- `Open | Frozen -> Closed` via `close_credit_line`
- Existing draws are never altered by freeze or close; they remain outstanding
  until settlement.

## Entry points

### Mutating

| Entry point | Authorization | Behaviour |
| --- | --- | --- |
| `open_credit_line(investor, business, currency, limit, rate_bps, max_tenor_secs, expires_at)` | investor | Validates limit, rate (`<= 10_000` bps), positive tenor, future expiry, and currency whitelist, then stores the facility and indexes it. |
| `draw_credit_line(line_id, invoice_id)` | invoice business | Requires an `Open`, unexpired facility with sufficient remaining capacity; invoice must be Verified, owned by the facility business, in the facility currency, within the tenor cap, and the investor must be verified/unfrozen. Calls the shared funding helper used by bid acceptance and records the draw against the facility. |
| `freeze_credit_line(line_id)` | investor | Blocks new draws without affecting existing draws. |
| `close_credit_line(line_id)` | investor | Permanently blocks new draws without affecting existing draws. |

### Read-only

| Entry point | Returns |
| --- | --- |
| `get_credit_line(line_id)` | `Result<CreditLine, QuickLendXError>` |
| `get_credit_lines_for_business(business, cursor, limit)` | `Result<CursorCreditLinesPage, QuickLendXError>` |
| `get_credit_lines_for_investor(investor, cursor, limit)` | `Result<CursorCreditLinesPage, QuickLendXError>` |

Paged getters use the same opaque generation-bound cursor encoding as the other
paged queries in `src/pagination.rs`. Limits are capped at `MAX_QUERY_LIMIT`.

## Funding and accounting

`src/escrow.rs` exposes shared internals used by both `accept_bid_and_fund` and
`draw_credit_line`:

- `load_fundable_invoice` enforces the common invoice/business funding guards.
- `fund_invoice_state` applies the origination fee, creates the escrow, marks
  the invoice funded, creates the Active investment, and emits/audits the
  funding events exactly once.

Draws do not create any `Bid` record. The synthetic funding amount is the
invoice face amount (`invoice.amount`), and the usual origination fee is
withheld exactly as in the auction path, so `invoice.funded_amount`,
`investment.amount` and `escrow.amount` match an accepted bid for the same
gross amount.

## Repayment and default

- **Settlement:** `settle_invoice_internal` calls
  `credit_line::release_line_on_settlement`, which subtracts the drawn amount
  from `CreditLine.outstanding` and removes the invoice-to-draw link. Capacity is
  restored even if the facility is frozen or closed.
- **Default:** default handling does not release the draw, so the drawn amount
  remains locked against the facility and continues to count toward exposure.
- **Invariants:** `invariants::check_solvency` verifies every facility's
  `outstanding` stays within `[0, limit]` and includes the aggregate facility
  outstanding in its solvency accounting.

## Events

- `CreditLineOpened`
- `CreditLineDrawn`
- `CreditLineFrozen`
- `CreditLineClosed`
- `CreditLineRepaid` (emitted when settlement releases a draw)

## Example

```rust
let line_id = client.open_credit_line(
    &investor,
    &business,
    &currency,
    &10_000,      // limit
    &500,         // 5% rate in bps
    &86_400,      // max tenor: 1 day
    &(now + 30 * 86_400),
);

client.draw_credit_line(&line_id, &invoice_id);

// On settlement, available capacity returns to 10_000.
let line = client.get_credit_line(&line_id).unwrap();
assert_eq!(line.outstanding, 0);
```
