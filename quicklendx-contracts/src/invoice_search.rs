use soroban_sdk::{BytesN, Env, String, Vec};

use crate::errors::QuickLendXError;
use crate::pagination::{cap_query_limit, decode_soroban_cursor, encode_soroban_cursor, Cursor};
use crate::storage::InvoiceStorage;
use crate::types::{Invoice, InvoiceStatus, SearchPage, SearchRank, SearchResult};

/// Maximum number of search results to return
pub const MAX_SEARCH_RESULTS: u32 = 50;

/// Maximum number of candidate invoices inspected per `search_invoices_paged` call.
pub const SEARCH_SCAN_BUDGET: u32 = 32;

/// Fixed status traversal order used by `search_invoices_paged` when `status` is `None`.
pub const SEARCH_STATUS_ORDER: [InvoiceStatus; 7] = [
    InvoiceStatus::Pending,
    InvoiceStatus::Verified,
    InvoiceStatus::Funded,
    InvoiceStatus::Paid,
    InvoiceStatus::Defaulted,
    InvoiceStatus::Cancelled,
    InvoiceStatus::Refunded,
];

const CURSOR_STATUS_SHIFT: u32 = 28;
const CURSOR_OFFSET_MASK: u32 = (1u32 << CURSOR_STATUS_SHIFT) - 1;
const STATUS_SCAN_MODE_TAG: u8 = 0;
const CUSTOMER_INDEX_MODE_TAG: u8 = 1;

/// Invoice search functionality with safe query semantics and relevance ranking
pub struct InvoiceSearch;

impl InvoiceSearch {
    /// Sanitize search query to prevent injection and ensure safe processing
    ///
    /// # Security Notes
    /// - Trims whitespace
    /// - Limits length to prevent buffer overflow
    /// - Rejects empty queries
    /// - Only allows printable ASCII characters
    pub fn sanitize_query(query: &String) -> Result<String, QuickLendXError> {
        let len = query.len() as usize;
        if len == 0 {
            return Err(QuickLendXError::InvalidDescription);
        }
        if len > 100 {
            return Err(QuickLendXError::InvalidDescription);
        }

        // Convert to lowercase for case-insensitive search
        let mut sanitized_bytes = alloc::vec::Vec::new();
        for byte in query.to_bytes().iter() {
            if byte.is_ascii_uppercase() {
                sanitized_bytes.push(byte + 32); // Convert to lowercase
            } else if byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b' ' {
                sanitized_bytes.push(byte);
            }
            // Skip other characters (punctuation, etc.)
        }

        let trimmed_str = core::str::from_utf8(&sanitized_bytes).unwrap_or("").trim();
        if trimmed_str.is_empty() {
            return Err(QuickLendXError::InvalidDescription);
        }

        Ok(String::from_str(query.env(), trimmed_str))
    }

    /// Search invoices with relevance ranking
    ///
    /// # Arguments
    /// * `env` - Soroban environment
    /// * `query` - Search query string (will be sanitized)
    ///
    /// # Returns
    /// * `Vec<SearchResult>` - Ranked search results, limited to MAX_SEARCH_RESULTS
    ///
    /// # Ranking Logic
    /// 1. Exact matches on invoice_id (highest priority)
    /// 2. Partial matches on description or customer_name
    /// 3. Sort by created_at timestamp (newest first) within same rank
    ///
    /// # Security Notes
    /// - Input sanitization prevents injection attacks
    /// - Memory-safe: bounded result set prevents DoS
    /// - Case-insensitive search
    pub fn search_invoices(env: &Env, query: String) -> Result<Vec<SearchResult>, QuickLendXError> {
        Self::search_invoices_filtered(env, query, false)
    }

    /// Search invoices with status scoping, bounded per-call scan budget, and
    /// opaque generation-bound cursor pagination.
    ///
    /// # Guarantees
    /// - Inspects at most [`SEARCH_SCAN_BUDGET`] candidate invoices per call,
    ///   even if fewer than `limit` matches are found.
    /// - Uses the customer-name secondary index directly when `query` (or its
    ///   sanitized form) has an exact match in `InvoiceStorage`, avoiding a
    ///   full status-index scan.
    /// - Binds the returned cursor to the relevant status-index generation(s),
    ///   returning [`QuickLendXError::UnstableCursor`] if a concurrent status
    ///   change occurred between pages.
    /// - Orders matches within each page by `rank` descending, then
    ///   `created_at` descending. Global ordering across pages follows the
    ///   underlying index order (and [`SEARCH_STATUS_ORDER`] when `status` is
    ///   `None`).
    pub fn search_invoices_paged(
        env: &Env,
        query: String,
        status: Option<InvoiceStatus>,
        cursor: Option<String>,
        limit: u32,
    ) -> Result<SearchPage, QuickLendXError> {
        let sanitized_query = Self::sanitize_query(&query)?;
        let capped_limit = cap_query_limit(limit);

        // Exact customer-name fast path via the customer secondary index.
        let customer_ids = Self::lookup_exact_customer_ids(env, &query, &sanitized_query);
        if !customer_ids.is_empty() {
            let generation =
                Self::search_cursor_generation(env, status, CUSTOMER_INDEX_MODE_TAG);
            let mut idx = match cursor {
                Some(raw) => {
                    let decoded = decode_soroban_cursor(&raw)?;
                    decoded.require_stable(generation)?;
                    let (slot, offset) = Self::unpack_search_offset(decoded.offset);
                    if slot != 0 {
                        return Err(QuickLendXError::InvalidCursor);
                    }
                    offset
                }
                None => 0,
            };

            if capped_limit == 0 {
                return Ok(SearchPage {
                    items: Vec::new(env),
                    next_cursor: None,
                    scanned: 0,
                });
            }

            let mut items = Vec::new(env);
            let mut scanned = 0u32;
            let total = customer_ids.len();

            while idx < total && scanned < SEARCH_SCAN_BUDGET && items.len() < capped_limit {
                let Some(invoice_id) = customer_ids.get(idx) else {
                    break;
                };
                idx += 1;
                scanned += 1;

                if let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) {
                    if status.is_some_and(|target| invoice.status != target) {
                        continue;
                    }
                    let rank = Self::calculate_rank(env, &invoice, &sanitized_query);
                    if rank != SearchRank::Other {
                        items.push_back(SearchResult {
                            invoice_id,
                            rank,
                            created_at: invoice.created_at,
                        });
                    }
                }
            }

            Self::sort_results(&mut items);

            let next_cursor = if idx < total {
                let packed = Self::pack_search_offset(0, idx)?;
                Some(encode_soroban_cursor(env, Cursor::new(packed, generation)))
            } else {
                None
            };

            return Ok(SearchPage {
                items,
                next_cursor,
                scanned,
            });
        }

        // Status-scoped (or fixed multi-status) bounded scan.
        let generation = Self::search_cursor_generation(env, status, STATUS_SCAN_MODE_TAG);
        let (start_status_idx, start_offset) = match cursor {
            Some(raw) => {
                let decoded = decode_soroban_cursor(&raw)?;
                decoded.require_stable(generation)?;
                let (slot, offset) = Self::unpack_search_offset(decoded.offset);
                match status {
                    Some(_) => {
                        if slot != 0 {
                            return Err(QuickLendXError::InvalidCursor);
                        }
                    }
                    None => {
                        if (slot as usize) >= SEARCH_STATUS_ORDER.len() {
                            return Err(QuickLendXError::InvalidCursor);
                        }
                    }
                }
                (slot as usize, offset)
            }
            None => (0usize, 0u32),
        };

        if capped_limit == 0 {
            return Ok(SearchPage {
                items: Vec::new(env),
                next_cursor: None,
                scanned: 0,
            });
        }

        let mut items = Vec::new(env);
        let mut scanned = 0u32;

        if let Some(target_status) = status {
            let ids = InvoiceStorage::get_raw_status_invoice_ids(env, target_status);
            let total = ids.len();
            let mut idx = start_offset;

            while idx < total && scanned < SEARCH_SCAN_BUDGET && items.len() < capped_limit {
                let Some(invoice_id) = ids.get(idx) else {
                    break;
                };
                idx += 1;
                scanned += 1;

                if let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) {
                    if invoice.status != target_status {
                        continue;
                    }
                    let rank = Self::calculate_rank(env, &invoice, &sanitized_query);
                    if rank != SearchRank::Other {
                        items.push_back(SearchResult {
                            invoice_id,
                            rank,
                            created_at: invoice.created_at,
                        });
                    }
                }
            }

            Self::sort_results(&mut items);

            let next_cursor = if idx < total {
                let packed = Self::pack_search_offset(0, idx)?;
                Some(encode_soroban_cursor(env, Cursor::new(packed, generation)))
            } else {
                None
            };

            return Ok(SearchPage {
                items,
                next_cursor,
                scanned,
            });
        }

        // status == None: walk SEARCH_STATUS_ORDER from (start_status_idx, start_offset).
        let mut cur_status_idx = start_status_idx;
        let mut cur_offset = start_offset;
        let mut has_more = false;

        while cur_status_idx < SEARCH_STATUS_ORDER.len() {
            let cur_status = SEARCH_STATUS_ORDER[cur_status_idx];
            let ids = InvoiceStorage::get_raw_status_invoice_ids(env, cur_status);
            let total = ids.len();

            while cur_offset < total && scanned < SEARCH_SCAN_BUDGET && items.len() < capped_limit {
                let Some(invoice_id) = ids.get(cur_offset) else {
                    break;
                };
                cur_offset += 1;
                scanned += 1;

                if let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) {
                    if invoice.status != cur_status {
                        continue;
                    }
                    let rank = Self::calculate_rank(env, &invoice, &sanitized_query);
                    if rank != SearchRank::Other {
                        items.push_back(SearchResult {
                            invoice_id,
                            rank,
                            created_at: invoice.created_at,
                        });
                    }
                }
            }

            if cur_offset < total {
                has_more = true;
                break;
            }

            cur_status_idx += 1;
            cur_offset = 0;

            if cur_status_idx < SEARCH_STATUS_ORDER.len()
                && (scanned >= SEARCH_SCAN_BUDGET || items.len() >= capped_limit)
            {
                has_more = true;
                break;
            }
        }

        Self::sort_results(&mut items);

        let next_cursor = if has_more {
            let packed = Self::pack_search_offset(cur_status_idx as u8, cur_offset)?;
            Some(encode_soroban_cursor(env, Cursor::new(packed, generation)))
        } else {
            None
        };

        Ok(SearchPage {
            items,
            next_cursor,
            scanned,
        })
    }

    fn lookup_exact_customer_ids(
        env: &Env,
        raw_query: &String,
        sanitized_query: &String,
    ) -> Vec<BytesN<32>> {
        let raw_ids = InvoiceStorage::get_raw_customer_invoice_ids(env, raw_query);
        if !raw_ids.is_empty() {
            return raw_ids;
        }
        if raw_query != sanitized_query {
            return InvoiceStorage::get_raw_customer_invoice_ids(env, sanitized_query);
        }
        Vec::new(env)
    }

    fn status_tag(status: InvoiceStatus) -> u8 {
        match status {
            InvoiceStatus::Pending => 1,
            InvoiceStatus::Verified => 2,
            InvoiceStatus::Funded => 3,
            InvoiceStatus::Paid => 4,
            InvoiceStatus::Defaulted => 5,
            InvoiceStatus::Cancelled => 6,
            InvoiceStatus::Refunded => 7,
        }
    }

    fn search_cursor_generation(
        env: &Env,
        status: Option<InvoiceStatus>,
        mode_tag: u8,
    ) -> u64 {
        let mut preimage = soroban_sdk::Bytes::from_slice(env, b"invoice_search_cursor_v1");
        preimage.append(&soroban_sdk::Bytes::from_array(env, &[mode_tag]));
        match status {
            Some(s) => {
                preimage.append(&soroban_sdk::Bytes::from_array(env, &[Self::status_tag(s)]));
                preimage.append(&soroban_sdk::Bytes::from_array(
                    env,
                    &InvoiceStorage::get_status_generation(env, s).to_be_bytes(),
                ));
            }
            None => {
                preimage.append(&soroban_sdk::Bytes::from_array(env, &[0u8]));
                for s in SEARCH_STATUS_ORDER {
                    preimage.append(&soroban_sdk::Bytes::from_array(
                        env,
                        &InvoiceStorage::get_status_generation(env, s).to_be_bytes(),
                    ));
                }
            }
        }
        let digest = env.crypto().sha256(&preimage).to_array();
        u64::from_be_bytes([
            digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6], digest[7],
        ])
    }

    fn pack_search_offset(status_idx: u8, offset: u32) -> Result<u32, QuickLendXError> {
        if offset > CURSOR_OFFSET_MASK {
            return Err(QuickLendXError::InvalidCursor);
        }
        Ok(((status_idx as u32) << CURSOR_STATUS_SHIFT) | offset)
    }

    fn unpack_search_offset(packed: u32) -> (u8, u32) {
        let status_idx = (packed >> CURSOR_STATUS_SHIFT) as u8;
        let offset = packed & CURSOR_OFFSET_MASK;
        (status_idx, offset)
    }

    /// Search invoices, optionally restricting results to invoices whose
    /// nominated debtor has acknowledged the current terms.
    pub fn search_invoices_filtered(
        env: &Env,
        query: String,
        acknowledged_only: bool,
    ) -> Result<Vec<SearchResult>, QuickLendXError> {
        let sanitized_query = Self::sanitize_query(&query)?;

        // Get all invoices (in a real implementation, this might be paginated or indexed)
        // For now, we'll search through all invoices
        let all_invoices = Self::get_all_invoice_ids(env);

        let mut results = Vec::new(env);

        for invoice_id in all_invoices.iter() {
            if let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) {
                if acknowledged_only && !invoice.is_debtor_acknowledged() {
                    continue;
                }
                let rank = Self::calculate_rank(env, &invoice, &sanitized_query);
                if rank != SearchRank::Other {
                    results.push_back(SearchResult {
                        invoice_id,
                        rank,
                        created_at: invoice.created_at,
                    });
                }
            }
        }

        // Sort by rank (descending) then by created_at (descending)
        Self::sort_results(&mut results);

        // Limit results
        let mut limited_results = Vec::new(env);
        let max_results = MAX_SEARCH_RESULTS.min(results.len());
        for i in 0..max_results {
            if let Some(result) = results.get(i) {
                limited_results.push_back(result);
            }
        }

        Ok(limited_results)
    }

    /// Return invoice IDs filtered by debtor acknowledgement status.
    pub fn get_invoices_by_acknowledgement(
        env: &Env,
        acknowledged_only: bool,
    ) -> Vec<BytesN<32>> {
        let mut matches = Vec::new(env);
        for invoice_id in Self::get_all_invoice_ids(env).iter() {
            if let Some(invoice) = InvoiceStorage::get_invoice(env, &invoice_id) {
                if invoice.is_debtor_acknowledged() == acknowledged_only {
                    matches.push_back(invoice_id);
                }
            }
        }
        matches
    }

    /// Calculate search relevance rank for an invoice
    fn calculate_rank(env: &Env, invoice: &Invoice, query: &String) -> SearchRank {
        // Check for exact invoice ID match (convert to hex string)
        let invoice_id_hex = Self::bytes_to_hex_string(env, &invoice.id);
        if invoice_id_hex == *query {
            return SearchRank::ExactId;
        }

        // Check partial matches in description
        if Self::contains_substring(&invoice.description, query) {
            return SearchRank::PartialMatch;
        }

        // Check partial matches in customer name (if available)
        if let Some(customer_name) = &invoice.metadata_customer_name {
            if Self::contains_substring(customer_name, query) {
                return SearchRank::PartialMatch;
            }
        }

        SearchRank::Other
    }

    /// Check if text contains query as substring (case-insensitive)
    fn contains_substring(text: &String, query: &String) -> bool {
        let text_lower = Self::to_lowercase(text);
        let query_lower = Self::to_lowercase(query);

        // Simple substring search
        if text_lower.len() < query_lower.len() {
            return false;
        }

        let text_lower_bytes = text_lower.to_bytes();
        let query_lower_bytes = query_lower.to_bytes();

        for i in 0..=(text_lower.len() - query_lower.len()) {
            let mut matches = true;
            for j in 0..query_lower.len() {
                if text_lower_bytes.get(i + j) != query_lower_bytes.get(j) {
                    matches = false;
                    break;
                }
            }
            if matches {
                return true;
            }
        }

        false
    }

    /// Convert string to lowercase
    fn to_lowercase(s: &String) -> String {
        let mut result_bytes = alloc::vec::Vec::new();
        for byte in s.to_bytes().iter() {
            if byte.is_ascii_uppercase() {
                result_bytes.push(byte + 32);
            } else {
                result_bytes.push(byte);
            }
        }
        String::from_str(s.env(), core::str::from_utf8(&result_bytes).unwrap_or(""))
    }

    /// Convert BytesN<32> to hex string for comparison
    fn bytes_to_hex_string(env: &Env, bytes: &BytesN<32>) -> String {
        let mut hex_bytes = alloc::vec::Vec::new();
        for byte in bytes.to_array().iter() {
            let high = byte >> 4;
            let low = byte & 0x0F;
            hex_bytes.push(Self::nibble_to_hex(high));
            hex_bytes.push(Self::nibble_to_hex(low));
        }
        String::from_str(env, core::str::from_utf8(&hex_bytes).unwrap_or(""))
    }

    /// Convert nibble to hex character
    fn nibble_to_hex(nibble: u8) -> u8 {
        if nibble < 10 {
            b'0' + nibble
        } else {
            b'a' + (nibble - 10)
        }
    }

    /// Get all invoice IDs, one linear pass over the status indexes.
    ///
    /// An invoice lives in exactly one status index at a time
    /// (`InvoiceStorage::update` moves it when the status changes), so no
    /// de-duplication is needed here.
    fn get_all_invoice_ids(env: &Env) -> Vec<BytesN<32>> {
        let mut all_ids = Vec::new(env);

        // Get from all status lists
        let statuses = [
            InvoiceStatus::Pending,
            InvoiceStatus::Verified,
            InvoiceStatus::Funded,
            InvoiceStatus::Paid,
            InvoiceStatus::Defaulted,
            InvoiceStatus::Cancelled,
            InvoiceStatus::Refunded,
        ];

        for status in statuses {
            let status_invoices = InvoiceStorage::get_invoices_by_status(env, status);
            for invoice_id in status_invoices.iter() {
                all_ids.push_back(invoice_id);
            }
        }

        // Debug-only guard: an ID appearing twice means the status indexes
        // were not maintained correctly (see InvoiceStorage::update).
        #[cfg(debug_assertions)]
        Self::debug_assert_unique_ids(&all_ids);

        all_ids
    }

    /// Panics in debug builds if any ID appears in more than one status index.
    #[cfg(debug_assertions)]
    fn debug_assert_unique_ids(ids: &Vec<BytesN<32>>) {
        for i in 0..ids.len() {
            for j in (i + 1)..ids.len() {
                debug_assert!(
                    ids.get(i) != ids.get(j),
                    "invoice id appears in more than one status index"
                );
            }
        }
    }

    /// Sort search results by rank (desc) then created_at (desc)
    fn sort_results(results: &mut Vec<SearchResult>) {
        // Simple bubble sort for small result sets (MAX_SEARCH_RESULTS = 50)
        let len = results.len();
        for i in 0..len {
            for j in 0..(len - i - 1) {
                if let (Some(a), Some(b)) = (results.get(j), results.get(j + 1)) {
                    let should_swap = match a.rank.cmp(&b.rank) {
                        core::cmp::Ordering::Less => true,
                        core::cmp::Ordering::Equal => a.created_at < b.created_at,
                        core::cmp::Ordering::Greater => false,
                    };

                    if should_swap {
                        // Swap elements
                        let temp = results
                            .get(j)
                            .unwrap_or_else(|| panic!("search result index out of bounds"));
                        results.set(
                            j,
                            results
                                .get(j + 1)
                                .unwrap_or_else(|| panic!("search result index out of bounds")),
                        );
                        results.set(j + 1, temp);
                    }
                }
            }
        }
    }
}

#[cfg(all(test, feature = "legacy-tests"))]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Address, Env, String, Vec};

    use crate::types::{Invoice, InvoiceCategory, InvoiceStatus, SearchRank};

    fn setup_test_env() -> Env {
        let env = Env::default();
        env.mock_all_auths();
        env
    }

    fn create_test_invoice(
        env: &Env,
        business: &Address,
        description: &str,
        customer_name: Option<&str>,
    ) -> Invoice {
        let mut invoice = Invoice::new(
            env,
            business.clone(),
            1000,
            Address::generate(env),
            env.ledger().timestamp() + 86400,
            String::from_str(env, description),
            InvoiceCategory::Services,
            Vec::new(env),
            None,
            None,
            None,
        )
        .unwrap();
        invoice.metadata_customer_name = customer_name.map(|name| String::from_str(env, name));
        invoice
    }

    #[test]
    fn test_sanitize_query() {
        let env = setup_test_env();

        // Valid query
        let query = String::from_str(&env, "test query");
        let sanitized = InvoiceSearch::sanitize_query(&query).unwrap();
        assert_eq!(sanitized, String::from_str(&env, "test query"));

        // Mixed case
        let query = String::from_str(&env, "Test Query");
        let sanitized = InvoiceSearch::sanitize_query(&query).unwrap();
        assert_eq!(sanitized, String::from_str(&env, "test query"));

        // With punctuation (should be removed)
        let query = String::from_str(&env, "test-query!");
        let sanitized = InvoiceSearch::sanitize_query(&query).unwrap();
        assert_eq!(sanitized, String::from_str(&env, "testquery"));

        // Empty query
        let query = String::from_str(&env, "");
        assert!(InvoiceSearch::sanitize_query(&query).is_err());

        // Only spaces
        let query = String::from_str(&env, "   ");
        assert!(InvoiceSearch::sanitize_query(&query).is_err());

        // Too long
        let long_query = String::from_str(&env, &"a".repeat(101));
        assert!(InvoiceSearch::sanitize_query(&long_query).is_err());
    }

    #[test]
    fn test_search_ranking() {
        let env = setup_test_env();
        let contract_id = env.register(crate::QuickLendXContract, ());
        let business = Address::generate(&env);

        env.as_contract(&contract_id, || {
            use crate::storage::InvoiceStorage;
            use crate::types::SearchFilters;
            use soroban_sdk::testutils::Ledger as _;

            env.ledger().set_timestamp(100);
            let invoice1 =
                create_test_invoice(&env, &business, "consulting services", Some("ABC Corp"));
            InvoiceStorage::store_invoice(&env, &invoice1);

            env.ledger().set_timestamp(200);
            let invoice2 =
                create_test_invoice(&env, &business, "consulting platform", Some("XYZ Ltd"));
            InvoiceStorage::store_invoice(&env, &invoice2);

            let hex_id = InvoiceSearch::bytes_to_hex_string(&env, &invoice1.id);
            env.ledger().set_timestamp(300);
            let mut invoice3 =
                create_test_invoice(&env, &business, "marketing campaign", None);
            invoice3.description = hex_id.clone();
            InvoiceStorage::store_invoice(&env, &invoice3);

            // Partial matches are ordered newest first (created_at descending)
            let query = String::from_str(&env, "consulting");
            let results =
                InvoiceSearch::search_invoices(&env, &query, &SearchFilters::default()).unwrap();
            assert_eq!(results.len(), 2);
            assert_eq!(results.get(0).unwrap().invoice.id, invoice2.id);
            assert_eq!(results.get(0).unwrap().rank, SearchRank::PartialMatch);
            assert_eq!(results.get(1).unwrap().invoice.id, invoice1.id);
            assert_eq!(results.get(1).unwrap().rank, SearchRank::PartialMatch);

            // Exact ID match ranks before PartialMatch even when older
            let id_results =
                InvoiceSearch::search_invoices(&env, &hex_id, &SearchFilters::default()).unwrap();
            assert_eq!(id_results.len(), 2);
            assert_eq!(id_results.get(0).unwrap().invoice.id, invoice1.id);
            assert_eq!(id_results.get(0).unwrap().rank, SearchRank::ExactId);
            assert_eq!(id_results.get(1).unwrap().invoice.id, invoice3.id);
            assert_eq!(id_results.get(1).unwrap().rank, SearchRank::PartialMatch);

            // Test no match
            let query = String::from_str(&env, "nonexistent");
            assert_eq!(
                InvoiceSearch::calculate_rank(&env, &invoice1, &query),
                SearchRank::Other
            );
        });
    }

    #[test]
    fn test_contains_substring() {
        let env = setup_test_env();

        let text = String::from_str(&env, "hello world");
        let query = String::from_str(&env, "world");
        assert!(InvoiceSearch::contains_substring(&text, &query));

        let query = String::from_str(&env, "WORLD");
        assert!(InvoiceSearch::contains_substring(&text, &query)); // case insensitive

        let query = String::from_str(&env, "nonexistent");
        assert!(!InvoiceSearch::contains_substring(&text, &query));
    }

    #[test]
    fn test_bytes_to_hex_string() {
        let env = setup_test_env();
        let bytes = BytesN::<32>::from_array(
            &env,
            &[
                0x12, 0x34, 0xAB, 0xCD, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                0, 0, 0, 0, 0, 0, 0, 0,
            ],
        );

        let hex = InvoiceSearch::bytes_to_hex_string(&env, &bytes);
        assert_eq!(
            hex,
            String::from_str(
                &env,
                "1234abcd00000000000000000000000000000000000000000000000000000000"
            )
        );
    }
}

#[cfg(test)]
mod all_invoice_ids_tests {
    use super::*;
    use crate::types::{DisputeStatus, InvoiceCategory};
    use soroban_sdk::{testutils::Address as _, Address};

    fn invoice_fixture(env: &Env, seed: u8, status: InvoiceStatus) -> Invoice {
        let mut bytes = [0u8; 32];
        bytes[0] = seed;
        let party = Address::generate(env);
        Invoice {
            id: BytesN::from_array(env, &bytes),
            business: Address::generate(env),
            amount: 100_000_000,
            currency: Address::generate(env),
            due_date: 1_000,
            status,
            category: InvoiceCategory::Services,
            description: String::from_str(env, "test invoice"),
            metadata_customer_name: None,
            metadata_customer_address: None,
            metadata_tax_id: None,
            metadata_notes: None,
            metadata_line_items: Vec::new(env),
            tags: Vec::new(env),
            average_rating: None,
            created_at: 100,
            funded_amount: 0,
            funded_at: None,
            investor: None,
            settled_at: None,
            total_ratings: 0,
            ratings: Vec::new(env),
            dispute_status: DisputeStatus::None,
            dispute: crate::types::Dispute {
                created_by: party.clone(),
                created_at: 0,
                reason: String::from_str(env, ""),
                evidence: String::from_str(env, ""),
                resolution: String::from_str(env, ""),
                resolved_by: party,
                resolved_at: 0,
                resolution_outcome: crate::types::DisputeResolution::None,
                votes: Vec::new(env),
            },
            total_paid: 0,
            payment_history: Vec::new(env),
            origination_fee_bps: None,
            late_payment_penalty_bps: None,
            early_payment_discount_bps: None,
            debtor: None,
            debtor_acknowledged_at: None,
            debtor_ack_hash: None,
        }
    }

    /// #3450: an invoice is in exactly one status index at a time, so the
    /// collected ID list must contain every invoice once - including one that
    /// changed status after being stored.
    #[test]
    fn get_all_invoice_ids_has_no_duplicates_after_status_transition() {
        let env = Env::default();
        let contract_id = env.register(crate::QuickLendXContract, ());

        let pending = invoice_fixture(&env, 1, InvoiceStatus::Pending);
        let verified = invoice_fixture(&env, 2, InvoiceStatus::Verified);
        let mut funded = invoice_fixture(&env, 3, InvoiceStatus::Funded);

        let ids = env.as_contract(&contract_id, || {
            InvoiceStorage::store(&env, &pending);
            InvoiceStorage::store(&env, &verified);
            InvoiceStorage::store(&env, &funded);

            // Moving Funded -> Paid must remove the id from the Funded index and
            // add it to the Paid index, so it is still collected exactly once.
            funded.status = InvoiceStatus::Paid;
            InvoiceStorage::update(&env, &funded);

            InvoiceSearch::get_all_invoice_ids(&env)
        });

        assert_eq!(ids.len(), 3, "every stored invoice must be collected once");

        for i in 0..ids.len() {
            for j in (i + 1)..ids.len() {
                assert_ne!(
                    ids.get(i),
                    ids.get(j),
                    "invoice id collected more than once across status indexes"
                );
            }
        }

        let mut moved_count = 0;
        for id in ids.iter() {
            if id == funded.id {
                moved_count += 1;
            }
        }
        assert_eq!(moved_count, 1, "the moved invoice must appear exactly once");
    }
}
