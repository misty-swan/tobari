use std::{collections::BTreeSet, path::PathBuf};

use libsql::params;
use tobari_api::{db::DbPool, migrations::run_migrations};
use uuid::Uuid;

struct TempDbFile(PathBuf);

impl Drop for TempDbFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let wal = PathBuf::from(format!("{}-wal", self.0.display()));
        let shm = PathBuf::from(format!("{}-shm", self.0.display()));
        let _ = std::fs::remove_file(wal);
        let _ = std::fs::remove_file(shm);
    }
}

async fn query_i64(
    conn: &libsql::Connection,
    sql: &str,
    p: impl libsql::params::IntoParams,
) -> i64 {
    let mut rows = conn.query(sql, p).await.expect("query should succeed");
    let row = rows
        .next()
        .await
        .expect("row step should succeed")
        .expect("expected at least one row");
    row.get::<i64>(0).expect("column 0 should be i64")
}

async fn insert_user(conn: &libsql::Connection, id: &str, provider: &str, subject: &str) {
    conn.execute(
        "INSERT INTO users (id, auth_provider, provider_subject) VALUES (?1, ?2, ?3);",
        params![id, provider, subject],
    )
    .await
    .expect("valid user insert should succeed");
}

#[tokio::test]
async fn creates_all_nine_tables_and_is_idempotent() {
    let pool = DbPool::in_memory().await.expect("in-memory db");

    let first_applied = run_migrations(&pool).await.expect("first migration");
    assert_eq!(first_applied, 1);

    let second_applied = run_migrations(&pool).await.expect("second migration");
    assert_eq!(second_applied, 0);

    let conn = pool.connect().await.expect("connect");
    let mut rows = conn
        .query(
            "SELECT name FROM sqlite_master
             WHERE type = 'table'
               AND name NOT LIKE 'sqlite_%'
               AND name != '_schema_migrations'
             ORDER BY name;",
            (),
        )
        .await
        .expect("list tables");

    let mut actual = BTreeSet::new();
    while let Some(row) = rows.next().await.expect("next table row") {
        let name: String = row.get(0).expect("table name");
        actual.insert(name);
    }

    let expected: BTreeSet<String> = [
        "users",
        "auth_challenges",
        "refresh_tokens",
        "subscriptions",
        "webhook_events",
        "usage_quotas",
        "guest_ip_buckets",
        "tobari_statuses",
        "status_followers",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();

    assert_eq!(actual, expected);
    assert_eq!(actual.len(), 9);
}

#[tokio::test]
async fn enforces_foreign_keys_pragma_on_every_connection() {
    let mem_pool = DbPool::in_memory().await.expect("in-memory db");
    let mem_conn = mem_pool.connect().await.expect("in-memory connect");
    assert_eq!(query_i64(&mem_conn, "PRAGMA foreign_keys;", ()).await, 1);

    let temp_path = std::env::temp_dir().join(format!("tobari_fk_test_{}.db", Uuid::now_v7()));
    let _guard = TempDbFile(temp_path.clone());

    let file_pool = DbPool::local_file(&temp_path)
        .await
        .expect("local file pool");
    let applied = run_migrations(&file_pool).await.expect("migrate file db");
    assert_eq!(applied, 1);

    let conn_one = file_pool.connect().await.expect("first connection");
    let conn_two = file_pool.connect().await.expect("second connection");

    assert_eq!(query_i64(&conn_one, "PRAGMA foreign_keys;", ()).await, 1);
    assert_eq!(query_i64(&conn_two, "PRAGMA foreign_keys;", ()).await, 1);
}

#[tokio::test]
async fn enforces_all_check_and_unique_constraints() {
    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");
    let conn = pool.connect().await.expect("connect");

    // 1. users: auth_provider, plan_tier, trial_*_remaining defaults/ranges, UNIQUE(auth_provider, provider_subject)
    for (idx, provider) in ["apple", "google", "email", "passkey"].iter().enumerate() {
        let uid = format!("u_{idx}");
        let subj = format!("subj_{idx}");
        insert_user(&conn, &uid, provider, &subj).await;
    }

    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject) VALUES ('u_bad_p', 'twitter', 's1');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject, plan_tier) VALUES ('u_bad_t', 'apple', 's2', 'pro');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject, trial_hydrogen_remaining) VALUES ('u_bad_h1', 'apple', 's3', -1);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject, trial_hydrogen_remaining) VALUES ('u_bad_h2', 'apple', 's4', 4);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject, trial_refine_remaining) VALUES ('u_bad_r1', 'apple', 's5', -1);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject, trial_refine_remaining) VALUES ('u_bad_r2', 'apple', 's6', 4);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO users (id, auth_provider, provider_subject) VALUES ('u_dup', 'apple', 'subj_0');",
            (),
        )
        .await
        .is_err()
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT trial_hydrogen_remaining FROM users WHERE id = 'u_0';",
            ()
        )
        .await,
        3
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT trial_refine_remaining FROM users WHERE id = 'u_0';",
            ()
        )
        .await,
        3
    );

    // 2. auth_challenges: UNIQUE(token_hash)
    conn.execute(
        "INSERT INTO auth_challenges (id, email_hash, token_hash, expires_at) VALUES ('ac_1', 'eh1', 'th_same', '2026-12-01T00:00:00Z');",
        (),
    )
    .await
    .expect("valid auth_challenge");
    assert!(
        conn.execute(
            "INSERT INTO auth_challenges (id, email_hash, token_hash, expires_at) VALUES ('ac_2', 'eh2', 'th_same', '2026-12-01T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );

    // 3. refresh_tokens: UNIQUE(token_hash)
    conn.execute(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ('rt_1', 'u_0', 'rt_hash_same', '2026-12-01T00:00:00Z');",
        (),
    )
    .await
    .expect("valid refresh_token");
    assert!(
        conn.execute(
            "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES ('rt_2', 'u_1', 'rt_hash_same', '2026-12-01T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );

    // 4. subscriptions: billing_provider, status, UNIQUE(billing_provider, external_subscription_id)
    for (idx, (provider, status)) in [
        ("stripe", "active"),
        ("app_store", "trialing"),
        ("play_store", "past_due"),
        ("stripe", "canceled"),
        ("app_store", "expired"),
    ]
    .iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
             VALUES (?1, 'u_0', ?2, ?3, ?4, '2026-12-31T00:00:00Z');",
            params![format!("sub_{idx}"), *provider, format!("ext_{idx}"), *status],
        )
        .await
        .expect("valid subscription");
    }
    assert!(
        conn.execute(
            "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
             VALUES ('sub_bad_p', 'u_0', 'paypal', 'ext_bad_1', 'active', '2026-12-31T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
             VALUES ('sub_bad_s', 'u_0', 'stripe', 'ext_bad_2', 'paused', '2026-12-31T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
             VALUES ('sub_dup', 'u_1', 'stripe', 'ext_0', 'active', '2026-12-31T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );

    // 5. webhook_events: billing_provider, PK(billing_provider, event_id)
    conn.execute(
        "INSERT INTO webhook_events (billing_provider, event_id) VALUES ('stripe', 'evt_1');",
        (),
    )
    .await
    .expect("valid stripe webhook");
    conn.execute(
        "INSERT INTO webhook_events (billing_provider, event_id) VALUES ('revenuecat', 'evt_1');",
        (),
    )
    .await
    .expect("valid revenuecat webhook");
    assert!(
        conn.execute(
            "INSERT INTO webhook_events (billing_provider, event_id) VALUES ('apple', 'evt_2');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO webhook_events (billing_provider, event_id) VALUES ('stripe', 'evt_1');",
            (),
        )
        .await
        .is_err()
    );

    // 6. usage_quotas: period_type, non-negative counts
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
         VALUES ('user:u_0', 'daily', '2026-11-24', 1, 2);",
        (),
    )
    .await
    .expect("valid daily quota");
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
         VALUES ('user:u_0', 'monthly', '2026-11', 0, 0);",
        (),
    )
    .await
    .expect("valid monthly quota");
    assert!(
        conn.execute(
            "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
             VALUES ('user:u_0', 'weekly', '2026-W48', 0, 0);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
             VALUES ('guest:g1', 'daily', '2026-11-24', -1, 0);",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
             VALUES ('guest:g2', 'daily', '2026-11-24', 0, -1);",
            (),
        )
        .await
        .is_err()
    );

    // 7. guest_ip_buckets: non-negative request_count
    conn.execute(
        "INSERT INTO guest_ip_buckets (ip_hash, period_key, request_count) VALUES ('iphash_1', '2026-11-24', 3);",
        (),
    )
    .await
    .expect("valid guest_ip_bucket");
    assert!(
        conn.execute(
            "INSERT INTO guest_ip_buckets (ip_hash, period_key, request_count) VALUES ('iphash_2', '2026-11-24', -1);",
            (),
        )
        .await
        .is_err()
    );

    // 8. tobari_statuses: curtain_state, battery_level, preset_message_code, is_sharing_enabled, UNIQUE(share_slug)
    conn.execute(
        "INSERT INTO tobari_statuses (user_id, curtain_state, battery_level, preset_message_code, share_slug, is_sharing_enabled)
         VALUES ('u_0', 'lowered', 1, 'resting', 'slug_u_0_12345678901234', 1);",
        (),
    )
    .await
    .expect("valid tobari_status 1");
    conn.execute(
        "INSERT INTO tobari_statuses (user_id, curtain_state, battery_level, preset_message_code, share_slug, is_sharing_enabled)
         VALUES ('u_1', 'open', 5, 'available', 'slug_u_1_12345678901234', 0);",
        (),
    )
    .await
    .expect("valid tobari_status 2");
    for preset in ["quiet_night", "focusing", "recharging"] {
        conn.execute(
            "UPDATE tobari_statuses SET preset_message_code = ?1 WHERE user_id = 'u_1';",
            [preset],
        )
        .await
        .expect("valid preset_message_code");
    }

    assert!(
        conn.execute(
            "UPDATE tobari_statuses SET curtain_state = 'closed' WHERE user_id = 'u_0';",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "UPDATE tobari_statuses SET battery_level = 0 WHERE user_id = 'u_0';",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "UPDATE tobari_statuses SET battery_level = 6 WHERE user_id = 'u_0';",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "UPDATE tobari_statuses SET preset_message_code = 'custom' WHERE user_id = 'u_0';",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "UPDATE tobari_statuses SET is_sharing_enabled = 2 WHERE user_id = 'u_0';",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO tobari_statuses (user_id, share_slug) VALUES ('u_2', 'slug_u_0_12345678901234');",
            (),
        )
        .await
        .is_err()
    );

    // 9. status_followers: CHECK(follower_user_id <> target_user_id), UNIQUE(follower_user_id, target_user_id)
    assert!(
        conn.execute(
            "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
             VALUES ('sf_self', 'u_0', 'u_0', 'myself');",
            (),
        )
        .await
        .is_err()
    );
    conn.execute(
        "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
         VALUES ('sf_1', 'u_0', 'u_1', 'friend');",
        (),
    )
    .await
    .expect("valid follow");
    assert!(
        conn.execute(
            "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
             VALUES ('sf_dup', 'u_0', 'u_1', 'friend again');",
            (),
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn enforces_foreign_keys_and_on_delete_cascade() {
    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");
    let conn = pool.connect().await.expect("connect");

    // Orphan inserts must be rejected by FK enforcement
    assert!(
        conn.execute(
            "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
             VALUES ('rt_orphan', 'missing_user', 'hash_orphan', '2026-12-01T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
             VALUES ('sub_orphan', 'missing_user', 'stripe', 'ext_orphan', 'active', '2026-12-01T00:00:00Z');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO tobari_statuses (user_id, share_slug) VALUES ('missing_user', 'slug_orphan_1234567890');",
            (),
        )
        .await
        .is_err()
    );

    insert_user(&conn, "user_a", "apple", "apple_a").await;
    insert_user(&conn, "user_b", "google", "google_b").await;

    assert!(
        conn.execute(
            "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
             VALUES ('sf_bad_follower', 'missing_user', 'user_b', 'bad');",
            (),
        )
        .await
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
             VALUES ('sf_bad_target', 'user_a', 'missing_user', 'bad');",
            (),
        )
        .await
        .is_err()
    );

    // Populate child records for user_a and user_b
    conn.execute(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
         VALUES ('rt_a', 'user_a', 'rt_hash_a', '2026-12-01T00:00:00Z'),
                ('rt_b', 'user_b', 'rt_hash_b', '2026-12-01T00:00:00Z');",
        (),
    )
    .await
    .expect("refresh tokens");

    conn.execute(
        "INSERT INTO subscriptions (id, user_id, billing_provider, external_subscription_id, status, current_period_end)
         VALUES ('sub_a', 'user_a', 'stripe', 'ext_sub_a', 'active', '2026-12-01T00:00:00Z'),
                ('sub_b', 'user_b', 'stripe', 'ext_sub_b', 'active', '2026-12-01T00:00:00Z');",
        (),
    )
    .await
    .expect("subscriptions");

    conn.execute(
        "INSERT INTO tobari_statuses (user_id, share_slug)
         VALUES ('user_a', 'slug_user_a_1234567890'),
                ('user_b', 'slug_user_b_1234567890');",
        (),
    )
    .await
    .expect("tobari statuses");

    conn.execute(
        "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname)
         VALUES ('sf_ab', 'user_a', 'user_b', 'Bさん'),
                ('sf_ba', 'user_b', 'user_a', 'Aさん');",
        (),
    )
    .await
    .expect("mutual status followers");

    // Delete user_a and verify cascade across all referencing tables
    conn.execute("DELETE FROM users WHERE id = 'user_a';", ())
        .await
        .expect("delete user_a");

    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = 'user_a';",
            ()
        )
        .await,
        0
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM subscriptions WHERE user_id = 'user_a';",
            ()
        )
        .await,
        0
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM tobari_statuses WHERE user_id = 'user_a';",
            ()
        )
        .await,
        0
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM status_followers WHERE follower_user_id = 'user_a' OR target_user_id = 'user_a';",
            ()
        )
        .await,
        0
    );

    // user_b records remain untouched
    assert_eq!(
        query_i64(&conn, "SELECT COUNT(*) FROM users WHERE id = 'user_b';", ()).await,
        1
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = 'user_b';",
            ()
        )
        .await,
        1
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM subscriptions WHERE user_id = 'user_b';",
            ()
        )
        .await,
        1
    );
    assert_eq!(
        query_i64(
            &conn,
            "SELECT COUNT(*) FROM tobari_statuses WHERE user_id = 'user_b';",
            ()
        )
        .await,
        1
    );
}
