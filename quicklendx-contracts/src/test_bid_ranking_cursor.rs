//! Cursor-based bid ranking pagination tests.

#[cfg(test)]
mod test_bid_ranking_cursor {
    use crate::bid::{Bid, BidStatus, BidStorage};
    use crate::errors::QuickLendXError;
    use crate::QuickLendXContract;
    use alloc::vec::Vec;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::{Address, BytesN, Env, String};

    fn setup() -> (Env, Address) {
        let env = Env::default();
        let contract_id = env.register(QuickLendXContract, ());
        (env, contract_id)
    }

    fn invoice_id(env: &Env, seed: u8) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        bytes[0] = seed;
        BytesN::from_array(env, &bytes)
    }

    fn make_bid(
        env: &Env,
        invoice_id: &BytesN<32>,
        bid_amount: i128,
        expected_return: i128,
        timestamp: u64,
        status: BidStatus,
        id_suffix: u8,
    ) -> Bid {
        let mut bid_id_bytes = [0u8; 32];
        bid_id_bytes[0] = 0xB1;
        bid_id_bytes[1] = 0xD0;
        bid_id_bytes[2..10].copy_from_slice(&timestamp.to_be_bytes());
        bid_id_bytes[30] = id_suffix;
        bid_id_bytes[31] = id_suffix;

        Bid {
            bid_id: BytesN::from_array(env, &bid_id_bytes),
            invoice_id: invoice_id.clone(),
            investor: Address::generate(env),
            bid_amount,
            expected_return,
            timestamp,
            status,
            expiration_timestamp: timestamp.saturating_add(604_800),
        }
    }

    fn persist(env: &Env, contract_id: &Address, bid: &Bid) {
        env.as_contract(contract_id, || {
            BidStorage::store_bid(env, bid);
            BidStorage::add_bid_to_invoice(env, &bid.invoice_id, &bid.bid_id);
        });
    }

    #[test]
    fn get_best_bid_matches_first_ranked_bid() {
        let (env, contract_id) = setup();
        env.ledger().with_mut(|l| l.timestamp = 10_000);
        let inv = invoice_id(&env, 120);

        for i in 1..=5u8 {
            let bid = make_bid(
                &env,
                &inv,
                1_000,
                1_000 + (i as i128) * 250,
                100,
                BidStatus::Placed,
                i,
            );
            persist(&env, &contract_id, &bid);
        }

        let (ranked, best) = env.as_contract(&contract_id, || {
            let ranked = BidStorage::rank_bids(&env, &inv).expect("bid ranking should succeed");
            let best = BidStorage::get_best_bid(&env, &inv).expect("best bid query should succeed");
            (ranked, best)
        });

        assert!(!ranked.is_empty(), "expected at least one placed bid");
        let first = ranked.get(0).expect("first ranked bid");
        let best = best.expect("best bid must exist when ranking is non-empty");
        assert_eq!(
            best.bid_id, first.bid_id,
            "get_best_bid must equal rank_bids()[0]"
        );
    }

    #[test]
    fn cursor_walk_visits_every_bid_once_in_order() {
        let (env, contract_id) = setup();
        env.ledger().with_mut(|l| l.timestamp = 10_000);
        let inv = invoice_id(&env, 121);
        let total_count = 7u32;
        let page_limit = 3u32;

        for i in 1..=7u8 {
            let bid = make_bid(
                &env,
                &inv,
                1_000,
                1_000 + (i as i128) * 250,
                100,
                BidStatus::Placed,
                i,
            );
            persist(&env, &contract_id, &bid);
        }

        let ranked_ids: Vec<[u8; 32]> = env.as_contract(&contract_id, || {
            let ranked = BidStorage::rank_bids(&env, &inv).expect("bid ranking should succeed");
            let mut ids = Vec::new();
            for bid in ranked.iter() {
                ids.push(bid.bid_id.to_array());
            }
            ids
        });

        let mut collected: Vec<[u8; 32]> = Vec::new();
        let mut cursor: Option<String> = None;
        let mut pages = 0u32;

        loop {
            let page = env.as_contract(&contract_id, || {
                BidStorage::rank_bids_paged(&env, &inv, cursor.clone(), page_limit)
                    .expect("paged bid ranking should succeed")
            });
            pages += 1;
            assert!(pages <= 10, "cursor pagination did not terminate");
            assert_eq!(page.total_count, total_count);

            for bid in page.items.iter() {
                collected.push(bid.bid_id.to_array());
            }

            if page.has_more {
                let next = page.next_cursor.expect("has_more requires next_cursor");
                cursor = Some(next);
            } else {
                assert!(
                    page.next_cursor.is_none(),
                    "next_cursor must be absent on the final page"
                );
                break;
            }
        }

        assert_eq!(pages, 3, "7 bids with limit 3 must span 3 pages");
        assert_eq!(
            collected, ranked_ids,
            "cursor walk must visit every bid exactly once in ranked order"
        );
    }

    #[test]
    fn cursor_becomes_stale_after_new_bid_is_placed() {
        let (env, contract_id) = setup();
        env.ledger().with_mut(|l| l.timestamp = 10_000);
        let inv = invoice_id(&env, 122);

        for i in 1..=4u8 {
            let bid = make_bid(
                &env,
                &inv,
                1_000,
                1_000 + (i as i128) * 200,
                100,
                BidStatus::Placed,
                i,
            );
            persist(&env, &contract_id, &bid);
        }

        let cursor = env.as_contract(&contract_id, || {
            let page = BidStorage::rank_bids_paged(&env, &inv, None, 2)
                .expect("first page should succeed");
            assert_eq!(page.items.len(), 2);
            assert!(page.has_more, "first page must report more results");
            page.next_cursor.expect("next_cursor must be present")
        });

        let new_bid = make_bid(
            &env,
            &inv,
            1_000,
            9_000,
            100,
            BidStatus::Placed,
            9,
        );
        persist(&env, &contract_id, &new_bid);

        let result = env.as_contract(&contract_id, || {
            BidStorage::rank_bids_paged(&env, &inv, Some(cursor), 2)
        });

        assert_eq!(
            result.err(),
            Some(QuickLendXError::UnstableCursor),
            "cursor must be rejected after the ranked snapshot changes"
        );
    }
}
