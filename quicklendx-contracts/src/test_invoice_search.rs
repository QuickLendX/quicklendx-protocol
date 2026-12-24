#[cfg(test)]
mod test_invoice_search {
    use crate::invoice_search::{InvoiceSearch, MAX_SEARCH_RESULTS};
    use crate::storage::InvoiceStorage;
    use crate::types::{
        Dispute, DisputeResolution, DisputeStatus, Invoice, InvoiceCategory, InvoiceStatus,
        SearchRank,
    };
    use crate::QuickLendXContract;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Address, BytesN, Env, String, Vec};

    fn setup_test_env() -> Env {
        let env = Env::default();
        env.mock_all_auths();
        env
    }

    fn with_contract<T>(env: &Env, f: impl FnOnce() -> T) -> T {
        let contract_id = env.register(QuickLendXContract, ());
        env.as_contract(&contract_id, f)
    }

    fn make_invoice_id(env: &Env, seed: u32) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        bytes[0..4].copy_from_slice(&seed.to_be_bytes());
        BytesN::from_array(env, &bytes)
    }

    fn bytes_to_hex(bytes: &[u8; 32]) -> alloc::string::String {
        let mut hex = alloc::string::String::with_capacity(64);
        for &b in bytes {
            let hi = b >> 4;
            let lo = b & 0x0f;
            hex.push(if hi < 10 { (b'0' + hi) as char } else { (b'a' + hi - 10) as char });
            hex.push(if lo < 10 { (b'0' + lo) as char } else { (b'a' + lo - 10) as char });
        }
        hex
    }

    fn create_test_invoice(
        env: &Env,
        business: &Address,
        description: &str,
        customer_name: Option<&str>,
        id_override: Option<BytesN<32>>,
        seed: u32,
    ) -> Invoice {
        let id = id_override.unwrap_or_else(|| make_invoice_id(env, seed));

        let dispute = Dispute {
            created_by: business.clone(),
            created_at: 0,
            reason: String::from_str(env, ""),
            evidence: String::from_str(env, ""),
            resolution: String::from_str(env, ""),
            resolved_by: business.clone(),
            resolved_at: 0,
            resolution_outcome: DisputeResolution::None,
            votes: Vec::new(env),
        };

        Invoice {
            id,
            business: business.clone(),
            amount: 1000,
            currency: Address::generate(env),
            due_date: env.ledger().timestamp() + 86400,
            status: InvoiceStatus::Verified,
            created_at: env.ledger().timestamp(),
            description: String::from_str(env, description),
            metadata_customer_name: customer_name.map(|name| String::from_str(env, name)),
            metadata_customer_address: None,
            metadata_tax_id: None,
            metadata_notes: None,
            metadata_line_items: Vec::new(env),
            category: InvoiceCategory::Services,
            tags: Vec::new(env),
            funded_amount: 0,
            funded_at: None,
            investor: None,
            settled_at: None,
            average_rating: None,
            total_ratings: 0,
            ratings: Vec::new(env),
            dispute_status: DisputeStatus::None,
            dispute,
            total_paid: 0,
            payment_history: Vec::new(env),
            origination_fee_bps: None,
            late_payment_penalty_bps: None,
            early_payment_discount_bps: None,
        }
    }

    #[test]
    fn test_search_invoices_exact_id_match() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        // InvoiceSearch::calculate_rank matches exact IDs against the 64-char lowercase hex encoding.
        let mut id_bytes = [0u8; 32];
        id_bytes[0] = 0xab;
        id_bytes[1] = 0xcd;
        id_bytes[2] = 0xef;
        let invoice_id = BytesN::from_array(&env, &id_bytes);
        let hex_query = bytes_to_hex(&id_bytes);

        let invoice = create_test_invoice(
            &env,
            &business,
            "consulting services",
            Some("ABC Corp"),
            Some(invoice_id),
            1,
        );

        let query = String::from_str(&env, &hex_query);
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 1);
        assert_eq!(results.get(0).unwrap().rank, SearchRank::ExactId);
        assert_eq!(results.get(0).unwrap().invoice_id, invoice.id);
    }

    #[test]
    fn test_search_invoices_partial_description_match() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        let invoice1 = create_test_invoice(
            &env,
            &business,
            "software development services",
            Some("XYZ Ltd"),
            None,
            1,
        );
        let invoice2 = create_test_invoice(
            &env,
            &business,
            "marketing campaign",
            Some("ABC Corp"),
            None,
            2,
        );

        let query = String::from_str(&env, "software");
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice1);
            InvoiceStorage::store_invoice(&env, &invoice2);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 1);
        assert_eq!(results.get(0).unwrap().rank, SearchRank::PartialMatch);
        assert_eq!(results.get(0).unwrap().invoice_id, invoice1.id);
    }

    #[test]
    fn test_search_invoices_customer_name_match() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        let invoice1 = create_test_invoice(
            &env,
            &business,
            "consulting",
            Some("ABC Corporation"),
            None,
            1,
        );
        let invoice2 =
            create_test_invoice(&env, &business, "development", Some("XYZ Ltd"), None, 2);

        let query = String::from_str(&env, "abc");
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice1);
            InvoiceStorage::store_invoice(&env, &invoice2);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 1);
        assert_eq!(results.get(0).unwrap().rank, SearchRank::PartialMatch);
        assert_eq!(results.get(0).unwrap().invoice_id, invoice1.id);
    }

    #[test]
    fn test_search_invoices_multiple_results_ranking() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        // ExactId requires matching the full 64-char hex ID; put the same hex in the second
        // invoice's description so both match and ExactId ranks above PartialMatch.
        let mut id_bytes = [0u8; 32];
        id_bytes[0] = 0xde;
        id_bytes[1] = 0xad;
        id_bytes[2] = 0xbe;
        id_bytes[3] = 0xef;
        let exact_id = BytesN::from_array(&env, &id_bytes);
        let hex_query = bytes_to_hex(&id_bytes);

        let invoice_exact = create_test_invoice(
            &env,
            &business,
            "general services",
            Some("Test Corp"),
            Some(exact_id),
            1,
        );
        let partial_desc = alloc::format!("reference {}", hex_query);
        let invoice_partial = create_test_invoice(
            &env,
            &business,
            &partial_desc,
            Some("Other Corp"),
            None,
            2,
        );

        let query = String::from_str(&env, &hex_query);
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice_exact);
            InvoiceStorage::store_invoice(&env, &invoice_partial);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 2);

        let first = results.get(0).unwrap();
        assert_eq!(first.rank, SearchRank::ExactId);
        assert_eq!(first.invoice_id, invoice_exact.id);

        let second = results.get(1).unwrap();
        assert_eq!(second.rank, SearchRank::PartialMatch);
        assert_eq!(second.invoice_id, invoice_partial.id);
    }

    #[test]
    fn test_search_invoices_no_matches() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        let invoice = create_test_invoice(
            &env,
            &business,
            "consulting services",
            Some("ABC Corp"),
            None,
            1,
        );

        let query = String::from_str(&env, "nonexistent");
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 0);
    }

    #[test]
    fn test_search_invoices_case_insensitive() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        let invoice = create_test_invoice(
            &env,
            &business,
            "SOFTWARE DEVELOPMENT",
            Some("ABC CORP"),
            None,
            1,
        );

        let query = String::from_str(&env, "software");
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 1);
        assert_eq!(results.get(0).unwrap().rank, SearchRank::PartialMatch);
    }

    #[test]
    fn test_search_invoices_input_sanitization() {
        let env = setup_test_env();

        // Test empty query
        let empty_query = String::from_str(&env, "");
        assert!(InvoiceSearch::sanitize_query(&empty_query).is_err());

        // Test query with only spaces
        let spaces_query = String::from_str(&env, "   ");
        assert!(InvoiceSearch::sanitize_query(&spaces_query).is_err());

        // Test too long query
        let long_query = String::from_str(&env, &"a".repeat(101));
        assert!(InvoiceSearch::sanitize_query(&long_query).is_err());

        // Test valid query with punctuation (should be removed)
        let punctuated_query = String::from_str(&env, "test-query!");
        let sanitized = InvoiceSearch::sanitize_query(&punctuated_query).unwrap();
        assert_eq!(sanitized, String::from_str(&env, "testquery"));
    }

    #[test]
    fn test_search_invoices_result_limit() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        let query = String::from_str(&env, "service");
        let results = with_contract(&env, || {
            // Create more than MAX_SEARCH_RESULTS invoices
            for i in 0..60u32 {
                let description = alloc::format!("service {}", i);
                let invoice =
                    create_test_invoice(&env, &business, &description, None, None, i + 1);
                InvoiceStorage::store_invoice(&env, &invoice);
            }
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        // Should be limited to MAX_SEARCH_RESULTS
        assert_eq!(results.len(), MAX_SEARCH_RESULTS);
    }

    #[test]
    fn test_search_invoices_relevance_ordering() {
        let env = setup_test_env();
        let business = Address::generate(&env);

        // Create invoices at different times
        let mut invoice1 =
            create_test_invoice(&env, &business, "old service", Some("Test Corp"), None, 1);
        invoice1.created_at = 1000;

        let mut invoice2 =
            create_test_invoice(&env, &business, "new service", Some("Test Corp"), None, 2);
        invoice2.created_at = 2000;

        let query = String::from_str(&env, "service");
        let results = with_contract(&env, || {
            InvoiceStorage::store_invoice(&env, &invoice1);
            InvoiceStorage::store_invoice(&env, &invoice2);
            InvoiceSearch::search_invoices(&env, query).unwrap()
        });

        assert_eq!(results.len(), 2);

        // Should be ordered by created_at descending (newest first)
        assert_eq!(results.get(0).unwrap().created_at, 2000);
        assert_eq!(results.get(1).unwrap().created_at, 1000);
    }
}
