# Indexer — Transaction Semantics

## Overview

The ingestion layer (`src/services/ingestion.ts`) processes on-chain event batches atomically. Either the full batch is committed together with the cursor advance, or nothing is written.

## Unit of work

```
ingestBatch(store, events, batchCursor)
  1. Read current cursor from store
  2. If batchCursor <= currentCursor → skip (idempotent)
  3. Validate every event in the batch
  4. store.commitBatch(events, batchCursor)   ← atomic
```

Steps 1–3 happen in application memory. Only step 4 touches durable state, so a crash before step 4 leaves the store unchanged and the batch can be safely retried.

## Idempotency

### Batch cursor

Re-submitting a batch with a cursor that has already been committed returns `skipped: true` and makes no writes. This means retries after a crash are safe — the second attempt either commits (if the first truly failed) or is a no-op (if the first succeeded but the caller didn't receive the acknowledgement).

### Event-level `(tx_hash, event_index)`

The persisted raw-event layer enforces a second idempotency invariant independent of the batch cursor:

- Each on-chain event is uniquely identified by `(tx_hash, event_index)`.
- Migration `v011_raw_events_unique` creates the `raw_events` table and the `raw_events_idempotency` unique index on that pair.
- Normal ingestion inserts with `ON CONFLICT(tx_hash, event_index) DO NOTHING`, so a re-delivered event in a different batch is ignored instead of duplicated.
- Reorg recovery re-ingests with `replaceOnConflict: true`, using `ON CONFLICT DO UPDATE` so canonical rows replace orphaned data for the same key.

**Invariant:** at most one row exists per `(tx_hash, event_index)`. The scheduled invariant suite (`checkRawEventIdempotency`) scans for accidental duplicates and alerts if any are found.

SQLite `UNIQUE` violations surface as `RawEventDuplicateError` (code `RAW_EVENT_DUPLICATE`) rather than crashing the process.

## Partial-failure prevention

All events in a batch are validated **before** `commitBatch` is called. If any event is malformed, the entire batch is rejected and the store is not touched. This prevents "half-indexed" states where some events from a batch are persisted but others are not.

## Store contract

`IngestionStore` has three methods:

| Method | Responsibility |
|--------|---------------|
| `getCursor()` | Return the last committed cursor (or `null`). |
| `commitBatch(events, cursor)` | Persist events and advance cursor atomically. Must throw on failure without partial writes. |
| `rollbackTo(cursor)` | Delete events above `cursor` and reset the committed cursor. Used for reorg recovery. |

`InMemoryIngestionStore` and `SqliteIngestionStore` satisfy this contract. Production uses the SQLite implementation backed by `raw_events`.

## Freshness state semantics

- The backend persists current indexer freshness in the SQLite table `freshness_state`.
- On boot, `backend/src/services/freshnessService.ts` loads the saved cursor and timestamp from `freshness_state` and uses them to compute response freshness.
- If the table is empty or missing, the service falls back to the existing in-memory default behavior and returns a conservative freshness estimate.
- Updates to freshness state are debounced by 100ms to avoid repeated database writes during rapid cursor advancement.
- Concurrent freshness updates always keep the latest cursor/timestamp pair, and the final debounced write persists the most recent value.

## Event poller

`src/services/eventPoller.ts` lets the backend index the contract by itself
instead of relying on `POST /api/v1/events`. Enable it with
`EVENT_POLL_ENABLED=true` and `CONTRACT_ID=<C... strkey>`, then call
`startEventPoller()` during boot.

Each poll:

1. Skips the poll while the API is shedding load (`load-shedding` at its
   concurrency cap) or while a retention gap is pending.
2. Reads the chain head with `getLatestLedger`.
3. **Reorg check.** If the stored checkpoint (`indexer_state` key
   `event_poller_checkpoint`, `{ ledger, hash }`) is the committed cursor, its
   hash is compared with the node's current hash for that ledger
   (`getLedgers`). On mismatch the store is rolled back 16 ledgers with
   `rollbackTo`, a `MEDIUM` alert is raised, and those ledgers are re-ingested.
4. Fetches events from `cursor + 1` with `getEvents`, filtered by
   `CONTRACT_ID`, and pages with the RPC cursor. Topics and values are XDR
   `ScVal`s, decoded by `src/services/scValDecoder.ts`:
   - The first topic symbol (see `quicklendx-contracts/src/events/topics.rs`)
     becomes the event `type`, in the PascalCase names `EventProcessor` and the
     projections expect. `invoice_uploaded` becomes `InvoiceCreated`.
   - The map value becomes the payload. `i128` amounts are decimal strings,
     `BytesN` values are hex, and addresses are strkeys.
   - Unknown topics keep their raw symbol and undecodable events get the type
     `UndecodableContractEvent`. Both are still stored in `raw_events` with a
     warning, and neither stops the batch.
5. Commits through `ingestBatch`. A checkpoint only moves past a ledger once
   all of that ledger's events have been seen. A full page commits up to the
   ledger before its last event, and the final page commits up to the node's
   latest ledger. Restarts therefore resume from the stored cursor with no gaps,
   and re-delivered events are absorbed by the `(tx_hash, event_index)` key.
   The event index comes from the RPC event id: operation index × 1,000,000 +
   event index.
6. Stores the new checkpoint hash and reports `latest - cursor` to
   `lagMonitor.observe`.

**Retention gap.** If the next ledger is older than the node's retention window
(the `getEvents` "startLedger must be between..." error, or `oldestLedger`
above the start), the poller does the following and never skips ledgers:

- persists the gap in `indexer_state` (`event_poller_retention_gap`);
- raises a `HIGH` alert (`event-poller:retention-gap`);
- stops advancing, including across restarts.

To recover, run a backfill (`backfillService`) that covers the missing range,
then call `poller.resolveRetentionGap(runId)`. The run must be completed, not a
dry run, and must span from the first missing ledger up to the node's oldest
ledger minus one. The cursor then moves to the end of the run.

**RPC outages.** RPC errors leave the cursor unchanged. The poll interval backs
off up to 8x, and a `MEDIUM` alert (`event-poller:rpc-outage`) is raised after
5 consecutive failed polls.

**One poller at a time.** `startEventPoller()` registers the `event-poller`
scheduler job (`* * * * *`). The job holds the `scheduler_leases` row
(v013), polls every `EVENT_POLL_INTERVAL_MS`, and returns a few seconds before
the lease expires, so two instances never poll at the same time. A shutdown
step (`PRIORITY_INGESTION`) stops the poller and waits for the in-flight poll.

## Security notes

- Cursor can only advance, never regress. The idempotency check enforces this.
- Validation runs before any write, so invalid payloads cannot corrupt the index.
- The store interface is injected, making it straightforward to swap in a real DB-backed implementation with proper ACID transactions.

## Related docs

- [Dashboard indexer queries](../../docs/DASHBOARD_QUERIES.md) — operator-ready
  SQL for freshness, throughput, replay integrity, and materialized views.

- [Attestation Events — Schema and Lifecycle](../../quicklendx-contracts/docs/ATTESTATIONS.md) — full topic reference, `RawEvent` wire format, and attestation lifecycle for downstream integrators.

