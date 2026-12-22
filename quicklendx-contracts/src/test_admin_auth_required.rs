//! Auth-enforcement and source-level regression tests for admin entrypoints (#3508).
//!
//! Every admin entrypoint in `src/lib.rs` must require the admin's signature
//! (`require_auth()` / `AdminStorage::require_admin_auth`) before any decision
//! state read or mutation.

#[cfg(test)]
mod test_admin_auth_required {
    extern crate std;

    use crate::admin::{ADMIN_INITIALIZED_KEY, ADMIN_KEY};
    use crate::invoice::InvoiceStorage;
    use crate::types::{BusinessFreezeReason, InvoiceCategory, InvoiceStatus};
    use crate::{QuickLendXContract, QuickLendXContractClient};
    use soroban_sdk::{
        testutils::{Address as _, MockAuth, MockAuthInvoke},
        Address, BytesN, Env, IntoVal, String, Vec,
    };
    use std::string::String as StdString;
    use std::vec::Vec as StdVec;

    fn setup<'a>(env: &'a Env) -> (QuickLendXContractClient<'a>, Address) {
        let id = env.register(QuickLendXContract, ());
        let client = QuickLendXContractClient::new(env, &id);
        let admin = Address::generate(env);
        env.as_contract(&client.address, || {
            env.storage().instance().set(&ADMIN_KEY, &admin);
            env.storage().instance().set(&ADMIN_INITIALIZED_KEY, &true);
        });
        (client, admin)
    }

    fn seed_pending_invoice(env: &Env, client: &QuickLendXContractClient) -> BytesN<32> {
        let business = Address::generate(env);
        let currency = Address::generate(env);
        let due_date = env.ledger().timestamp() + 86_400;
        env.as_contract(&client.address, || {
            let invoice = crate::invoice::Invoice::new(
                env,
                business,
                10_000_000,
                currency,
                due_date,
                String::from_str(env, "test invoice"),
                InvoiceCategory::Services,
                Vec::new(env),
            );
            let id = invoice.id.clone();
            InvoiceStorage::store_invoice(env, &invoice);
            id
        })
    }

    fn seed_currencies(
        env: &Env,
        client: &QuickLendXContractClient,
        admin: &Address,
        currencies: &Vec<Address>,
    ) {
        env.as_contract(&client.address, || {
            let _ = crate::currency::CurrencyWhitelist::set_currencies(env, admin, currencies);
        });
    }

    // =========================================================================
    // verify_invoice
    // =========================================================================

    #[test]
    fn verify_invoice_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, _admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        let res = client.try_verify_invoice(&invoice_id);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned verify_invoice must fail with an auth error, got {:?}",
            res
        );
        let invoice = client.get_invoice(&invoice_id);
        assert_eq!(invoice.status, InvoiceStatus::Pending);
    }

    #[test]
    fn verify_invoice_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "verify_invoice",
                    args: (invoice_id.clone(),).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .verify_invoice(&invoice_id);

        let invoice = client.get_invoice(&invoice_id);
        assert_eq!(invoice.status, InvoiceStatus::Verified);
    }

    // =========================================================================
    // update_invoice_status
    // =========================================================================

    #[test]
    fn update_invoice_status_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, _admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        let res = client.try_update_invoice_status(&invoice_id, &InvoiceStatus::Paid);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned update_invoice_status must fail with an auth error, got {:?}",
            res
        );
        let invoice = client.get_invoice(&invoice_id);
        assert_eq!(invoice.status, InvoiceStatus::Pending);
    }

    #[test]
    fn update_invoice_status_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "update_invoice_status",
                    args: (invoice_id.clone(), InvoiceStatus::Paid).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .update_invoice_status(&invoice_id, &InvoiceStatus::Paid);

        let invoice = client.get_invoice(&invoice_id);
        assert_eq!(invoice.status, InvoiceStatus::Paid);
    }

    // =========================================================================
    // freeze_invoice
    // =========================================================================

    #[test]
    fn freeze_invoice_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        let res =
            client.try_freeze_invoice(&admin, &invoice_id, &BusinessFreezeReason::AdminAction);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned freeze_invoice must fail with an auth error, got {:?}",
            res
        );
        let is_frozen = env.as_contract(&client.address, || {
            InvoiceStorage::is_frozen(&env, &invoice_id)
        });
        assert!(!is_frozen);
    }

    #[test]
    fn freeze_invoice_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let invoice_id = seed_pending_invoice(&env, &client);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "freeze_invoice",
                    args: (
                        admin.clone(),
                        invoice_id.clone(),
                        BusinessFreezeReason::AdminAction,
                    )
                        .into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .freeze_invoice(&admin, &invoice_id, &BusinessFreezeReason::AdminAction);

        let is_frozen = env.as_contract(&client.address, || {
            InvoiceStorage::is_frozen(&env, &invoice_id)
        });
        assert!(is_frozen);
    }

    // =========================================================================
    // add_currencies_batch
    // =========================================================================

    #[test]
    fn add_currencies_batch_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let mut currencies = Vec::new(&env);
        currencies.push_back(Address::generate(&env));

        let res = client.try_add_currencies_batch(&admin, &currencies);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned add_currencies_batch must fail with an auth error, got {:?}",
            res
        );
        assert!(client.get_whitelisted_currencies().is_empty());
    }

    #[test]
    fn add_currencies_batch_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut currencies = Vec::new(&env);
        currencies.push_back(c1.clone());

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "add_currencies_batch",
                    args: (admin.clone(), currencies.clone()).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .add_currencies_batch(&admin, &currencies);

        let list = client.get_whitelisted_currencies();
        assert_eq!(list.len(), 1);
        assert_eq!(list.get(0), Some(c1));
    }

    // =========================================================================
    // remove_currency
    // =========================================================================

    #[test]
    fn remove_currency_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1.clone());
        seed_currencies(&env, &client, &admin, &initial);

        let res = client.try_remove_currency(&admin, &c1);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned remove_currency must fail with an auth error, got {:?}",
            res
        );
        assert_eq!(client.get_whitelisted_currencies().len(), 1);
    }

    #[test]
    fn remove_currency_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1.clone());
        seed_currencies(&env, &client, &admin, &initial);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "remove_currency",
                    args: (admin.clone(), c1.clone()).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .remove_currency(&admin, &c1);

        assert!(client.get_whitelisted_currencies().is_empty());
    }

    // =========================================================================
    // remove_currencies_batch
    // =========================================================================

    #[test]
    fn remove_currencies_batch_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1.clone());
        seed_currencies(&env, &client, &admin, &initial);

        let res = client.try_remove_currencies_batch(&admin, &initial);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned remove_currencies_batch must fail with an auth error, got {:?}",
            res
        );
        assert_eq!(client.get_whitelisted_currencies().len(), 1);
    }

    #[test]
    fn remove_currencies_batch_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1.clone());
        seed_currencies(&env, &client, &admin, &initial);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "remove_currencies_batch",
                    args: (admin.clone(), initial.clone()).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .remove_currencies_batch(&admin, &initial);

        assert!(client.get_whitelisted_currencies().is_empty());
    }

    // =========================================================================
    // set_currencies
    // =========================================================================

    #[test]
    fn set_currencies_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1.clone());
        seed_currencies(&env, &client, &admin, &initial);

        let replacement = Vec::new(&env);
        let res = client.try_set_currencies(&admin, &replacement);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned set_currencies must fail with an auth error, got {:?}",
            res
        );
        assert_eq!(client.get_whitelisted_currencies().len(), 1);
    }

    #[test]
    fn set_currencies_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let c2 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1);
        seed_currencies(&env, &client, &admin, &initial);

        let mut replacement = Vec::new(&env);
        replacement.push_back(c2.clone());
        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "set_currencies",
                    args: (admin.clone(), replacement.clone()).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .set_currencies(&admin, &replacement);

        let list = client.get_whitelisted_currencies();
        assert_eq!(list.len(), 1);
        assert_eq!(list.get(0), Some(c2));
    }

    // =========================================================================
    // clear_currencies
    // =========================================================================

    #[test]
    fn clear_currencies_rejects_unsigned_call_and_leaves_state_unchanged() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1);
        seed_currencies(&env, &client, &admin, &initial);

        let res = client.try_clear_currencies(&admin);
        assert!(
            matches!(res, Err(Err(_))),
            "unsigned clear_currencies must fail with an auth error, got {:?}",
            res
        );
        assert_eq!(client.get_whitelisted_currencies().len(), 1);
    }

    #[test]
    fn clear_currencies_succeeds_with_admin_auth_only() {
        let env = Env::default();
        let (client, admin) = setup(&env);
        let c1 = Address::generate(&env);
        let mut initial = Vec::new(&env);
        initial.push_back(c1);
        seed_currencies(&env, &client, &admin, &initial);

        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: &client.address,
                    fn_name: "clear_currencies",
                    args: (admin.clone(),).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .clear_currencies(&admin);

        assert!(client.get_whitelisted_currencies().is_empty());
    }

    // =========================================================================
    // Source-level regression check
    // =========================================================================

    /// Scan `source` for every `#[contractimpl]` method whose body calls
    /// `require_admin(` without also calling `require_auth` or
    /// `require_admin_auth`.
    fn find_require_admin_without_auth(source: &str) -> StdVec<StdString> {
        let mut offenders = StdVec::new();
        let bytes = source.as_bytes();
        let mut idx = 0;

        while let Some(pos) = source[idx..].find("#[contractimpl]") {
            let attr_end = idx + pos + "#[contractimpl]".len();
            let Some(brace_rel) = source[attr_end..].find('{') else {
                break;
            };
            let impl_start = attr_end + brace_rel;
            let Some(impl_end) = matching_brace(bytes, impl_start) else {
                break;
            };
            let impl_body = &source[impl_start + 1..impl_end];

            let mut fn_idx = 0;
            while let Some(fn_rel) = impl_body[fn_idx..].find("pub fn ") {
                let name_start = fn_idx + fn_rel + "pub fn ".len();
                let name_end = impl_body[name_start..]
                    .find(|c: char| !c.is_alphanumeric() && c != '_')
                    .map(|off| name_start + off)
                    .unwrap_or(impl_body.len());
                let fn_name = &impl_body[name_start..name_end];

                let Some(fn_brace_rel) = impl_body[name_end..].find('{') else {
                    break;
                };
                let fn_body_start = name_end + fn_brace_rel;
                let Some(fn_body_end) = matching_brace(impl_body.as_bytes(), fn_body_start) else {
                    break;
                };
                let fn_body = &impl_body[fn_body_start + 1..fn_body_end];

                if fn_body.contains("require_admin(")
                    && !fn_body.contains("require_auth")
                    && !fn_body.contains("require_admin_auth")
                {
                    offenders.push(StdString::from(fn_name));
                }

                fn_idx = fn_body_end + 1;
            }

            idx = impl_end + 1;
        }

        offenders
    }

    fn matching_brace(bytes: &[u8], open_idx: usize) -> Option<usize> {
        let mut depth: usize = 0;
        let mut i = open_idx;
        while i < bytes.len() {
            match bytes[i] {
                b'{' => depth += 1,
                b'}' => {
                    depth = depth.checked_sub(1)?;
                    if depth == 0 {
                        return Some(i);
                    }
                }
                _ => {}
            }
            i += 1;
        }
        None
    }

    #[test]
    fn all_contractimpl_require_admin_entrypoints_require_auth() {
        let lib_src = include_str!("lib.rs");
        let offenders = find_require_admin_without_auth(lib_src);
        assert!(
            offenders.is_empty(),
            "#[contractimpl] methods calling require_admin( without require_auth / require_admin_auth: {:?}",
            offenders
        );
    }

    #[test]
    fn regression_scanner_catches_require_admin_only_entrypoint() {
        let sample = r#"
            #[contractimpl]
            impl Dummy {
                pub fn safe_op(env: Env, admin: Address) -> Result<(), QuickLendXError> {
                    admin.require_auth();
                    AdminStorage::require_admin(&env, &admin)?;
                    Ok(())
                }

                pub fn unsafe_op(env: Env, admin: Address) -> Result<(), QuickLendXError> {
                    AdminStorage::require_admin(&env, &admin)?;
                    Ok(())
                }
            }
        "#;
        let offenders = find_require_admin_without_auth(sample);
        assert_eq!(offenders, std::vec![StdString::from("unsafe_op")]);
    }
}
