# Invoice Search Relevance-Ranking Model

This document outlines the relevance ranking and ordering model implemented in the QuickLendX search subsystem (`InvoiceSearch::search_invoices`). Integrators building search interfaces, dashboard frontends, or automated monitoring tools should consult this guide to understand how results are ordered.

---

## Relevance Ranking Tiers (`SearchRank`)

When a search query is submitted, it is first sanitized (lowercase, printable ASCII, stripped punctuation) and then evaluated against all registered invoices. The contract classifies each match into one of three relevance tiers:

| Tier | Enum Variant | Matches On | Priority | Description |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1** | `SearchRank::ExactId` | Hex representation of Invoice ID | **Highest** | Surfaced first. An exact ID match indicates the user is searching for a specific record. |
| **Tier 2** | `SearchRank::PartialMatch` | Description or Customer Name | **Medium** | Surfaced next. A substring match (case-insensitive) on the invoice description or customer name. |
| **Tier 3** | `SearchRank::Other` | None | **None** | Excluded from the final search results. |

---

## Sorting and Ordering Algorithm

The query returns up to `MAX_SEARCH_RESULTS` (default: 50) sorted deterministically according to the following priorities:

1. **Relevance Rank (Descending)**: Results with higher ranking tiers always appear before lower tiers (i.e., `ExactId` > `PartialMatch`).
2. **Creation Timestamp (Descending)**: For results sharing the same ranking tier, the contract applies a secondary sort on `created_at` timestamp. Newer invoices are surfaced before older ones.
3. **Stability**: The sorting algorithm preserves relative order for items matching both tier and timestamp (stable sort).

```mermaid
graph TD
    A[Start Search] --> B[Sanitize Query]
    B --> C[Compute Relevance Tiers]
    C --> D[Filter Out SearchRank::Other]
    D --> E[Sort Descending by SearchRank]
    E --> F[Secondary Sort Descending by created_at]
    F --> G[Slice to MAX_SEARCH_RESULTS]
    G --> H[Return Results]
```

---

## Integrator Best Practices

- **Case-Insensitive UI**: The contract automatically sanitizes queries and converts them to lowercase. UI elements do not need to convert queries before invoking the contract search.
- **ID Formatting**: If a user is searching by invoice ID, supply the full 64-character hex string of the `BytesN<32>` ID. This triggers the `ExactId` tier and guarantees that specific invoice surfaces first.
- **Result Limits**: The result vector is capped at 50 elements by the contract to ensure predictable WASM memory usage and low gas consumption.

---

## Cursor-Paged Contract Entrypoint (`search_invoices_paged`)

The on-chain read-only entrypoint `search_invoices_paged(query, status, cursor, limit) -> Result<SearchPage, QuickLendXError>` exposes invoice search with bounded per-call work and opaque cursor pagination.

### Return Type (`SearchPage`)

| Field | Type | Description |
| :--- | :--- | :--- |
| `items` | `Vec<SearchResult>` | Matches found during this scan step, sorted by `rank` descending then `created_at` descending. |
| `next_cursor` | `Option<String>` | Opaque URL-safe base64 cursor to resume scanning, or `None` when the scan is exhausted. |
| `scanned` | `u32` | Number of candidate invoices inspected in this call (`<= SEARCH_SCAN_BUDGET`). |

### Scan Budget & Paging Guarantees

- **Bounded per-call work**: Each call inspects at most `SEARCH_SCAN_BUDGET` (32) candidate invoices, even when fewer than `limit` matches are found. When the budget is reached with uninspected invoices remaining, `search_invoices_paged` returns the matches found so far (possibly empty) along with `next_cursor: Some(...)` so the caller can resume.
- **Status scoping**:
  - When `status` is `Some(s)`, only that status index is scanned.
  - When `status` is `None`, status indexes are scanned in the fixed order `Pending -> Verified -> Funded -> Paid -> Defaulted -> Cancelled -> Refunded`.
- **Exact customer-name fast path**: If `query` (or its sanitized form) matches an existing entry in the `InvoiceStorage` customer-name secondary index, `search_invoices_paged` iterates that index directly instead of scanning status indexes, while still honoring `status`, `limit`, and `SEARCH_SCAN_BUDGET`.
- **Ordering**:
  - **Within a page**: Sorted by `SearchRank` descending (`ExactId` > `PartialMatch`), then `created_at` descending.
  - **Across pages**: Global traversal order follows the underlying status index order (and the fixed status order when `status` is `None`), not a global sort across all invoices.
- **Cursor stability**: Each cursor encodes the scan position and a generation digest derived from the relevant status-index generation(s). If any covered status index mutates between pages, resuming with the stale cursor fails with `QuickLendXError::UnstableCursor`. Malformed or tampered cursors fail with `QuickLendXError::InvalidCursor`.
