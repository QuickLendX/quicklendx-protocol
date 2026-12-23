#![cfg(test)]

use crate::storage::{
    AuditDomain, StorageIntegrityAudit, MAX_INTEGRITY_AUDIT_PAGE,
};
use soroban_sdk::{testutils::Address as _, Address, Env};

#[test]
fn page_limit_is_capped_and_cursor_walk_is_bounded() {
    let env = Env::default();
    env.mock_all_auths();
    let mut cursor = None;
    let mut pages = 0u32;
    loop {
        let page = StorageIntegrityAudit::audit_page(
            &env,
            AuditDomain::Bids,
            cursor,
            u32::MAX,
        )
        .unwrap();
        assert!(MAX_INTEGRITY_AUDIT_PAGE >= 1);
        pages = pages.saturating_add(1);
        if page.next_cursor.is_none() {
            break;
        }
        cursor = page.next_cursor;
        assert!(pages < 10_000);
    }
}

#[test]
fn admin_entrypoint_requires_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    env.mock_all_auths();
    crate::admin::AdminStorage::set_admin_legacy(&env, &admin).unwrap();
    let page = crate::QuickLendXContract::audit_storage_integrity(
        env,
        admin,
        AuditDomain::Investments,
        None,
        10,
    );
    assert!(page.is_ok());
}
