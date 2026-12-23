//! Recipient-authorised notification entrypoints and counter reconciliation tests.

use crate::errors::QuickLendXError;
use crate::notifications::{
    DataKey, NotificationDeliveryStatus, NotificationPriority, NotificationStats,
    NotificationSystem, NotificationType,
};
use crate::{QuickLendXContract, QuickLendXContractClient, MAX_QUERY_LIMIT};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, String, Vec,
};

fn setup() -> (Env, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let contract_id = env.register(QuickLendXContract, ());
    let admin = Address::generate(&env);
    (env, contract_id, admin)
}

fn create_notif(env: &Env, contract_id: &Address, recipient: &Address) -> BytesN<32> {
    env.as_contract(contract_id, || {
        env.ledger().set_timestamp(env.ledger().timestamp() + 1);
        NotificationSystem::create_notification(
            env,
            recipient.clone(),
            NotificationType::InvoiceCreated,
            NotificationPriority::Medium,
            String::from_str(env, "Title"),
            String::from_str(env, "Body"),
            None,
        )
        .expect("create_notification failed")
    })
}

fn full_recount(env: &Env, contract_id: &Address, user: &Address) -> (NotificationStats, u32) {
    env.as_contract(contract_id, || {
        let mut stats = NotificationStats {
            total_sent: 0,
            total_delivered: 0,
            total_read: 0,
            total_failed: 0,
        };
        let mut unread = 0u32;
        for id in NotificationSystem::get_user_notifications(env, user).iter() {
            if let Some(n) = NotificationSystem::get_notification(env, &id) {
                if n.delivery_status != NotificationDeliveryStatus::Read {
                    unread += 1;
                }
                match n.delivery_status {
                    NotificationDeliveryStatus::Sent => stats.total_sent += 1,
                    NotificationDeliveryStatus::Delivered => {
                        stats.total_sent += 1;
                        stats.total_delivered += 1;
                    }
                    NotificationDeliveryStatus::Read => {
                        stats.total_sent += 1;
                        stats.total_delivered += 1;
                        stats.total_read += 1;
                    }
                    NotificationDeliveryStatus::Failed => stats.total_failed += 1,
                    NotificationDeliveryStatus::Pending => {}
                }
            }
        }
        (stats, unread)
    })
}

fn assert_counters_match_recount(
    env: &Env,
    contract_id: &Address,
    user: &Address,
) {
    let client = QuickLendXContractClient::new(env, contract_id);
    let (stats, unread) = full_recount(env, contract_id, user);
    let actual_stats = client.get_user_notification_stats(user);
    assert_eq!(actual_stats.total_sent, stats.total_sent);
    assert_eq!(actual_stats.total_delivered, stats.total_delivered);
    assert_eq!(actual_stats.total_read, stats.total_read);
    assert_eq!(actual_stats.total_failed, stats.total_failed);
    assert_eq!(client.get_notification_unread_count(user), unread);
}

#[test]
fn test_update_preferences_requires_auth_and_roundtrips() {
    let (env, contract_id, _) = setup();
    let user = Address::generate(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let mut prefs = client.get_notification_preferences(&user);
    assert!(!prefs.general);
    prefs.general = true;
    prefs.minimum_priority = NotificationPriority::High;

    env.set_auths(&[]);
    assert!(matches!(
        client.try_update_notification_preferences(&user, &prefs),
        Err(Err(_))
    ));
    assert!(
        !client.get_notification_preferences(&user).general,
        "unauthorised update must not persist"
    );

    env.mock_all_auths();
    client
        .update_notification_preferences(&user, &prefs)
        .expect("authorised preference update failed");
    let stored = client.get_notification_preferences(&user);
    assert!(stored.general);
    assert_eq!(stored.minimum_priority, NotificationPriority::High);
}

#[test]
fn test_preference_owner_mismatch_rejected() {
    let (env, contract_id, _) = setup();
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);
    let prefs = client.get_notification_preferences(&alice);

    assert_eq!(
        client.try_update_notification_preferences(&bob, &prefs),
        Err(Ok(QuickLendXError::Unauthorized))
    );
}

#[test]
fn test_mark_notification_read_requires_auth_and_recipient() {
    let (env, contract_id, _) = setup();
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let id = create_notif(&env, &contract_id, &alice);
    let client = QuickLendXContractClient::new(&env, &contract_id);

    env.set_auths(&[]);
    assert!(matches!(
        client.try_mark_notification_read(&alice, &id),
        Err(Err(_))
    ));

    env.mock_all_auths();
    assert_eq!(
        client.try_mark_notification_read(&bob, &id),
        Err(Ok(QuickLendXError::Unauthorized))
    );
    assert_eq!(
        client.get_notification(&id).unwrap().delivery_status,
        NotificationDeliveryStatus::Pending
    );

    client
        .mark_notification_read(&alice, &id)
        .expect("recipient should be able to mark read");
    assert_eq!(
        client.get_notification(&id).unwrap().delivery_status,
        NotificationDeliveryStatus::Read
    );
    assert_eq!(client.get_notification_unread_count(&alice), 0);
}

#[test]
fn test_illegal_transitions_rejected() {
    let (env, contract_id, _) = setup();
    let user = Address::generate(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let id = create_notif(&env, &contract_id, &user);
    client.mark_notification_read(&user, &id).unwrap();
    env.as_contract(&contract_id, || {
        let res = NotificationSystem::update_notification_status(
            &env,
            &id,
            NotificationDeliveryStatus::Sent,
        );
        assert_eq!(res, Err(QuickLendXError::InvalidNotificationTransition));
    });
    assert_eq!(
        client.get_notification(&id).unwrap().delivery_status,
        NotificationDeliveryStatus::Read
    );

    let id2 = create_notif(&env, &contract_id, &user);
    env.as_contract(&contract_id, || {
        NotificationSystem::update_notification_status(
            &env,
            &id2,
            NotificationDeliveryStatus::Sent,
        )
        .unwrap();
        NotificationSystem::update_notification_status(
            &env,
            &id2,
            NotificationDeliveryStatus::Delivered,
        )
        .unwrap();
        assert_eq!(
            NotificationSystem::update_notification_status(
                &env,
                &id2,
                NotificationDeliveryStatus::Failed,
            ),
            Err(QuickLendXError::InvalidNotificationTransition)
        );
        assert_eq!(
            NotificationSystem::update_notification_status(
                &env,
                &id2,
                NotificationDeliveryStatus::Sent,
            ),
            Err(QuickLendXError::InvalidNotificationTransition)
        );
    });
    assert_eq!(
        client.get_notification(&id2).unwrap().delivery_status,
        NotificationDeliveryStatus::Delivered
    );
}

#[test]
fn test_batch_read_requires_auth_recipient_and_cap() {
    let (env, contract_id, _) = setup();
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let id = create_notif(&env, &contract_id, &alice);
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let mut too_many = Vec::new(&env);
    for _ in 0..=MAX_QUERY_LIMIT {
        too_many.push_back(id.clone());
    }
    assert_eq!(
        client.try_mark_notifications_read_batch(&alice, &too_many),
        Err(Ok(QuickLendXError::BatchSizeExceeded))
    );

    let mut one = Vec::new(&env);
    one.push_back(id.clone());
    assert_eq!(
        client.try_mark_notifications_read_batch(&bob, &one),
        Err(Ok(QuickLendXError::Unauthorized))
    );

    env.set_auths(&[]);
    assert!(matches!(
        client.try_mark_notifications_read_batch(&alice, &one),
        Err(Err(_))
    ));

    env.mock_all_auths();
    let mut at_cap = Vec::new(&env);
    for _ in 0..MAX_QUERY_LIMIT {
        at_cap.push_back(id.clone());
    }
    client
        .mark_notifications_read_batch(&alice, &at_cap)
        .expect("batch at cap should succeed");
    assert_eq!(client.get_notification_unread_count(&alice), 0);
}

#[test]
fn test_counters_match_recount_across_create_read_fail() {
    let (env, contract_id, _) = setup();
    let user = Address::generate(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);

    let a = create_notif(&env, &contract_id, &user);
    let b = create_notif(&env, &contract_id, &user);
    let c = create_notif(&env, &contract_id, &user);
    let d = create_notif(&env, &contract_id, &user);
    assert_eq!(client.get_notification_unread_count(&user), 4);
    assert_counters_match_recount(&env, &contract_id, &user);

    client.mark_notification_read(&user, &a).unwrap();
    env.as_contract(&contract_id, || {
        NotificationSystem::update_notification_status(
            &env,
            &b,
            NotificationDeliveryStatus::Sent,
        )
        .unwrap();
        NotificationSystem::update_notification_status(
            &env,
            &b,
            NotificationDeliveryStatus::Failed,
        )
        .unwrap();
        NotificationSystem::update_notification_status(
            &env,
            &c,
            NotificationDeliveryStatus::Delivered,
        )
        .unwrap();
    });
    assert_eq!(client.get_notification_unread_count(&user), 3);
    assert_counters_match_recount(&env, &contract_id, &user);

    client.mark_notification_read(&user, &c).unwrap();
    env.as_contract(&contract_id, || {
        NotificationSystem::update_notification_status(
            &env,
            &d,
            NotificationDeliveryStatus::Failed,
        )
        .unwrap();
    });
    let stats = client.get_user_notification_stats(&user);
    assert_eq!(stats.total_read, 2);
    assert_eq!(stats.total_failed, 2);
    assert_eq!(client.get_notification_unread_count(&user), 2);
    assert_counters_match_recount(&env, &contract_id, &user);
}

#[test]
fn test_admin_recount_repairs_stale_counters_and_is_bounded() {
    let (env, contract_id, admin) = setup();
    let user = Address::generate(&env);
    let client = QuickLendXContractClient::new(&env, &contract_id);
    client.initialize_admin(&admin);

    let id = create_notif(&env, &contract_id, &user);
    env.as_contract(&contract_id, || {
        NotificationSystem::update_notification_status(
            &env,
            &id,
            NotificationDeliveryStatus::Failed,
        )
        .unwrap();
        // Simulate a legacy user with missing counters.
        env.storage()
            .persistent()
            .remove(&DataKey::UserUnreadCount(user.clone()));
        env.storage()
            .persistent()
            .remove(&DataKey::UserNotificationStats(user.clone()));
    });
    assert_eq!(client.get_notification_unread_count(&user), 0);
    assert_eq!(client.get_user_notification_stats(&user).total_failed, 0);
    assert_counters_match_recount(&env, &contract_id, &user);

    let mut users = Vec::new(&env);
    users.push_back(user.clone());
    let mut too_many = Vec::new(&env);
    for _ in 0..=MAX_QUERY_LIMIT {
        too_many.push_back(user.clone());
    }
    assert_eq!(
        client.try_recount_notification_counters(&admin, &too_many),
        Err(Ok(QuickLendXError::BatchSizeExceeded))
    );
    client
        .recount_notification_counters(&admin, &users)
        .unwrap();
    assert_eq!(client.get_notification_unread_count(&user), 1);
    assert_eq!(client.get_user_notification_stats(&user).total_failed, 1);

    let other = Address::generate(&env);
    assert!(matches!(
        client.try_recount_notification_counters(&other, &users),
        Err(Ok(QuickLendXError::NotAdmin))
    ));
}

#[test]
fn test_invalid_notification_transition_error_code_is_stable() {
    assert_eq!(QuickLendXError::InvalidNotificationTransition as u32, 2225);
}
