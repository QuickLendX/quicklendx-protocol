# Event projection mapping

The SQLite `raw_events` stream is the source of truth. Projection execution is
ordered by ledger, event index, then transaction hash during rebuild. Each
projected event is keyed by `(tx_hash, event_index)`; event handlers upsert or
transition the corresponding aggregate in the same SQLite transaction as the
raw-event batch. Invalid prerequisites/state transitions are persisted to
`projection_quarantine` and alerted, leaving the last valid aggregate state
unchanged.

| Event types (canonical and accepted aliases) | Read model | Mapping |
| --- | --- | --- |
| `InvoiceUploaded`, `InvoiceCreated`, `invoice_uploaded`, `invoice_created` | `invoices` | `invoice_id`/`id`, `business`, `amount`, `currency`, `due_date`; inserts `Pending`. |
| `InvoiceVerified`, `invoice_verified` | `invoices` | Requires `Pending`; transitions to `Verified`. |
| `InvoiceFunded`, `invoice_funded` | `invoices`, `settlements` | Requires invoice `Verified`; transitions invoice to `Funded` and creates a `Pending` settlement. |
| `EscrowCreated`, `FundsLocked`, `escrow_created` | `invoices`, `settlements` | Transitions a verified invoice to `Funded` if needed and moves/creates the settlement into escrow processing. |
| `InvoiceCancelled`, `invoice_cancelled` | `invoices` | Requires `Pending` or `Verified`; transitions to `Cancelled`. |
| `InvoiceSettled`, `InvoiceSettledFinal`, `invoice_settled`, `invoice_settled_final` | `invoices`, `settlements` | Requires funded/processing lifecycle; transitions invoice and settlement to `Paid`. |
| `InvoiceDefaulted`, `invoice_defaulted` | `invoices`, `settlements` | Requires funded/processing lifecycle; transitions invoice and settlement to `Defaulted`. |
| `BidPlaced`, `bid_placed` | `bids` | Requires invoice; maps bid identifiers, investor, amount, expected return, timestamp, expiration and inserts `Placed`. |
| `BidAccepted`, `bid_accepted` | `bids`, `invoices`, `settlements` | Requires `Placed`; transitions bid to `Accepted`, invoice to `Funded`, creates settlement. |
| `BidWithdrawn`, `BidCancelled`, `BidExpired` and lowercase topic forms | `bids` | Requires `Placed`; transitions to the matching terminal state. |
| `PaymentRecorded`, `payment_recorded` | `settlements` | Creates or updates a processing settlement with the payment amount and payer; final state comes from settlement/invoice completion events. |
| `SettlementCompleted`, `settlement_completed` | `settlements`, `invoices` | Completes a processing settlement and marks a funded invoice `Paid` when applicable. |
| `SettlementDefaulted`, `settlement_defaulted` | `settlements`, `invoices` | Marks processing settlement and funded invoice `Defaulted`. |
| `EscrowHeld`, `escrow_held` | `settlements` | Opens/starts a processing settlement. |
| `EscrowReleased`, `escrow_released` | `settlements` | Marks the processing settlement `Paid`. |
| `EscrowRefunded`, `escrow_refunded` | `settlements` | Marks the processing settlement `Defaulted`. |
| `DisputeCreated`, `DisputeOpened`, `dispute_created` | `projected_disputes` | Inserts `Disputed` using `created_by`/`initiator` and reason. |
| `DisputeUnderReview`, `dispute_under_review` | `projected_disputes` | Requires `Disputed`; transitions to `UnderReview`. |
| `DisputeResolved`, `dispute_resolved` | `projected_disputes` | Requires `Disputed` or `UnderReview`; transitions to `Resolved`. |

Events without a mapping are recorded in the raw stream and projection ledger as
no-op events; they do not mutate a read model. Use `npm run projections:rebuild`
from this package to truncate/replay all read models from the ordered raw stream.