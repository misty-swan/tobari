use std::{
    io,
    sync::{Arc, Mutex, Once},
};

use async_trait::async_trait;
use axum::{
    Json, Router,
    body::Body,
    extract::Path,
    http::{Method, Request, StatusCode, header},
    routing::post,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tobari_api::{
    build_router,
    clock::Clock,
    config::AppConfig,
    db::DbPool,
    mailer::EmailSender,
    migrations::run_migrations,
    routes::{
        auth::AuthSessionResponse,
        status::{
            FollowingListResponse, MyStatusResponse, PublicStatusResponse, RotateLinkResponse,
        },
    },
    state::AppState,
};
use tokio::{net::TcpListener, task::JoinHandle};
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;
use tracing_subscriber::fmt::MakeWriter;

static GLOBAL_TEST_TRACING: Once = Once::new();

fn ensure_global_test_tracing() {
    GLOBAL_TEST_TRACING.call_once(|| {
        let _ = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::INFO)
            .with_writer(io::sink)
            .try_init();
    });
}

#[derive(Clone, Default)]
struct SharedLogBuffer(Arc<Mutex<Vec<u8>>>);

struct BufferWriter(Arc<Mutex<Vec<u8>>>);

impl io::Write for BufferWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().expect("log lock").extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for SharedLogBuffer {
    type Writer = BufferWriter;

    fn make_writer(&'a self) -> Self::Writer {
        BufferWriter(Arc::clone(&self.0))
    }
}

struct FixedClock(i64);

impl Clock for FixedClock {
    fn now_unix_secs(&self) -> i64 {
        self.0
    }
}

#[derive(Clone, Default)]
struct CapturingMailer {
    sent: Arc<Mutex<Vec<(String, String)>>>,
}

impl CapturingMailer {
    fn last_token(&self) -> String {
        let guard = self.sent.lock().expect("mailer lock");
        let (_, url) = guard.last().expect("sent email");
        url.split("token=").nth(1).expect("token").to_owned()
    }
}

#[async_trait]
impl EmailSender for CapturingMailer {
    async fn send_magic_link(&self, to_email: &str, magic_link_url: &str) -> Result<(), String> {
        self.sent
            .lock()
            .expect("mailer lock")
            .push((to_email.to_owned(), magic_link_url.to_owned()));
        Ok(())
    }
}

struct MockGeminiServer {
    base_url: String,
    _server: JoinHandle<()>,
}

impl MockGeminiServer {
    async fn start() -> Self {
        let router = Router::new().route(
            "/v1beta/models/{model_and_action}",
            post(|Path(model_and_action): Path<String>| async move {
                let text = if model_and_action.contains("hydrogen") {
                    json!({
                        "replies": {
                            "polite": {
                                "text": "ご連絡ありがとうございます。確認のうえ折り返します。",
                                "note": "丁寧な一次返信です"
                            },
                            "soft": {
                                "text": "連絡ありがとう！確認してから改めて返すね。",
                                "note": "柔らかなトーンです"
                            },
                            "hold": {
                                "text": "確認しました。少し落ち着いたらお返事します。",
                                "note": "保留して余白を作ります"
                            }
                        }
                    })
                    .to_string()
                } else {
                    json!({
                        "urgency": "low",
                        "summary": "日程確認に関する連絡です。",
                        "detected_relationship": "friend",
                        "comfort_note": "すぐ返さなくても大丈夫です。"
                    })
                    .to_string()
                };

                Json(json!({
                    "candidates": [{
                        "finishReason": "STOP",
                        "content": {
                            "parts": [{ "text": text }]
                        }
                    }],
                    "usageMetadata": {
                        "promptTokenCount": 100,
                        "candidatesTokenCount": 50
                    }
                }))
            }),
        );

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock gemini");
        let addr = listener.local_addr().expect("addr");
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        Self {
            base_url: format!("http://{addr}"),
            _server: handle,
        }
    }
}

async fn send_json(
    app: &Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(token) = bearer {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let req = match body {
        Some(payload) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&payload).expect("json")))
            .expect("req"),
        None => builder.body(Body::empty()).expect("req"),
    };

    let res = app.clone().oneshot(req).await.expect("res");
    let status = res.status();
    let bytes = res.into_body().collect().await.expect("bytes").to_bytes();
    let parsed = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).expect("json")
    };
    (status, parsed)
}

async fn register_email_user(
    app: &Router,
    mailer: &CapturingMailer,
    email: &str,
    display_name: Option<&str>,
) -> AuthSessionResponse {
    let (status, _) = send_json(
        app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": email })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token = mailer.last_token();
    let (status, body) = send_json(
        app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({
            "provider": "email",
            "token": token,
            "display_name": display_name
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    serde_json::from_value(body).expect("session")
}

async fn run_text_filter(app: &Router, bearer: &str, text: &str) -> String {
    let boundary = "----tobariTestBoundary";
    let payload = format!(
        "--{boundary}\r\n\
         Content-Disposition: form-data; name=\"text\"\r\n\r\n\
         {text}\r\n\
         --{boundary}\r\n\
         Content-Disposition: form-data; name=\"relationship\"\r\n\r\n\
         friend\r\n\
         --{boundary}\r\n\
         Content-Disposition: form-data; name=\"stance\"\r\n\r\n\
         normal\r\n\
         --{boundary}--\r\n"
    );

    let req = Request::builder()
        .method(Method::POST)
        .uri("/v1/tobari/filter")
        .header(header::AUTHORIZATION, format!("Bearer {bearer}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(payload))
        .expect("multipart req");

    let res = app.clone().oneshot(req).await.expect("sse res");
    assert_eq!(res.status(), StatusCode::OK);
    let bytes = res
        .into_body()
        .collect()
        .await
        .expect("sse body")
        .to_bytes();
    String::from_utf8_lossy(&bytes).into_owned()
}

#[tokio::test]
async fn week4_e2e_register_trial3_share_follow_rotate_link_and_delete_all() {
    ensure_global_test_tracing();
    let mock_gemini = MockGeminiServer::start().await;
    let pool = DbPool::in_memory().await.expect("db");
    run_migrations(&pool).await.expect("migrate");

    let clock = Arc::new(FixedClock(1_795_530_000));
    let mailer = Arc::new(CapturingMailer::default());
    let mut cfg = AppConfig::for_test();
    cfg.gemini_api_base_url = mock_gemini.base_url.clone();

    let state =
        AppState::with_clock(pool.clone(), Arc::new(cfg), clock).with_mailer(mailer.clone());
    let app = build_router(state);

    let log_buf = SharedLogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_writer(log_buf.clone())
        .finish();

    async {
        // 1. User A registers -> gets 3 hydrogen + 3 refine trials
        let user_a = register_email_user(&app, &mailer, "user-a@example.com", Some("あおい")).await;
        assert_eq!(user_a.user.trial_hydrogen_remaining, 3);
        assert_eq!(user_a.user.trial_refine_remaining, 3);

        // 2. User A uses all 3 hydrogen trial filter runs
        for i in 0..3 {
            let sse = run_text_filter(
                &app,
                &user_a.access_token,
                &format!("テスト連絡 {i}: 来週どうですか？"),
            )
            .await;
            assert!(sse.contains("\"model_tier\":\"hydrogen\""));
            assert!(sse.contains("event: done"));
        }

        let (status, quota_val) = send_json(
            &app,
            Method::GET,
            "/v1/tobari/quota",
            Some(&user_a.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(quota_val["trial_hydrogen_remaining"], 0);
        assert_eq!(quota_val["used_today"], 3);

        // 3. User A turns on sharing and updates curtain status
        let (status, my_status_val) = send_json(
            &app,
            Method::PUT,
            "/v1/status/me",
            Some(&user_a.access_token),
            Some(json!({
                "curtain_state": "lowered",
                "battery_level": 2,
                "preset_message_code": "quiet_night",
                "expected_return_at": "2026-11-25T22:00:00Z",
                "is_sharing_enabled": true
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let my_status: MyStatusResponse = serde_json::from_value(my_status_val).expect("my status");
        assert!(my_status.is_sharing_enabled);
        assert_eq!(my_status.follower_count, 0);
        assert_eq!(my_status.max_followers, 1);
        let initial_slug = my_status.share_slug.clone();
        assert!(initial_slug.len() >= 16);

        // 4. Unauthenticated public status page fetch
        let (status, pub_val) = send_json(
            &app,
            Method::GET,
            &format!("/v1/status/public/{initial_slug}"),
            None,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let pub_status: PublicStatusResponse =
            serde_json::from_value(pub_val).expect("public status");
        assert_eq!(pub_status.display_name.as_deref(), Some("あおい"));
        assert_eq!(pub_status.battery_level, 2);

        // 5. User B registers and follows User A
        let user_b = register_email_user(&app, &mailer, "user-b@example.com", Some("かえで")).await;
        let (status, follow_val) = send_json(
            &app,
            Method::POST,
            "/v1/status/following",
            Some(&user_b.access_token),
            Some(json!({
                "share_slug": initial_slug,
                "nickname": "Aさん"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(follow_val["nickname"], "Aさん");

        let (status, list_val) = send_json(
            &app,
            Method::GET,
            "/v1/status/following",
            Some(&user_b.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let list: FollowingListResponse = serde_json::from_value(list_val).expect("following list");
        assert_eq!(list.items.len(), 1);
        assert_eq!(list.items[0].nickname, "Aさん");

        // User A sees follower_count = 1
        let (status, me_val) = send_json(
            &app,
            Method::GET,
            "/v1/status/me",
            Some(&user_a.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(me_val["follower_count"], 1);

        // 6. User A rotates link -> old link becomes 404, User B's following list becomes empty silently
        let (status, rot_val) = send_json(
            &app,
            Method::POST,
            "/v1/status/me/rotate-link",
            Some(&user_a.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let rotated: RotateLinkResponse = serde_json::from_value(rot_val).expect("rotate");
        assert_ne!(rotated.share_slug, initial_slug);
        assert_eq!(rotated.revoked_follower_count, 1);

        let (status, _) = send_json(
            &app,
            Method::GET,
            &format!("/v1/status/public/{initial_slug}"),
            None,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, list_after_val) = send_json(
            &app,
            Method::GET,
            "/v1/status/following",
            Some(&user_b.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let list_after: FollowingListResponse =
            serde_json::from_value(list_after_val).expect("list after");
        assert!(list_after.items.is_empty());

        // 7. User A deletes account -> all records physically removed & old JWT becomes 401
        let (status, _) = send_json(
            &app,
            Method::DELETE,
            "/v1/auth/me",
            Some(&user_a.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);

        let (status, _) = send_json(
            &app,
            Method::GET,
            "/v1/status/me",
            Some(&user_a.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let conn = pool.connect().await.expect("conn");
        for (table, col, val) in [
            ("users", "id", user_a.user.id.clone()),
            ("refresh_tokens", "user_id", user_a.user.id.clone()),
            ("tobari_statuses", "user_id", user_a.user.id.clone()),
            ("status_followers", "target_user_id", user_a.user.id.clone()),
            (
                "usage_quotas",
                "subject_key",
                format!("user:{}", user_a.user.id),
            ),
        ] {
            let sql = format!("SELECT COUNT(*) FROM {table} WHERE {col} = ?1;");
            let mut rows = conn.query(&sql, [val]).await.expect("count");
            let count: i64 = rows
                .next()
                .await
                .expect("next")
                .expect("row")
                .get(0)
                .expect("col");
            drop(rows);
            assert_eq!(count, 0, "expected 0 rows in {table}");
        }

        // Zero-retention check: neither share_slug nor email appears in logs
        let log_text = String::from_utf8_lossy(&log_buf.0.lock().expect("logs")).into_owned();
        assert!(!log_text.contains(&initial_slug));
        assert!(!log_text.contains(&rotated.share_slug));
        assert!(!log_text.contains("user-a@example.com"));
        assert!(!log_text.contains("user-b@example.com"));
    }
    .with_subscriber(subscriber)
    .await;
}

#[tokio::test]
async fn musubi_plan_limits_and_edge_cases_are_enforced() {
    ensure_global_test_tracing();
    let pool = DbPool::in_memory().await.expect("db");
    run_migrations(&pool).await.expect("migrate");

    let clock = Arc::new(FixedClock(1_795_530_000));
    let mailer = Arc::new(CapturingMailer::default());
    let mut cfg = AppConfig::for_test();
    cfg.burst_limit_per_minute = 100;
    let state =
        AppState::with_clock(pool.clone(), Arc::new(cfg), clock).with_mailer(mailer.clone());
    let app = build_router(state);

    let u_free_1 = register_email_user(&app, &mailer, "f1@example.com", None).await;
    let u_free_2 = register_email_user(&app, &mailer, "f2@example.com", None).await;
    let u_plus_target = register_email_user(&app, &mailer, "pt@example.com", Some("極相手")).await;
    let u_plus_follower = register_email_user(&app, &mailer, "pf@example.com", None).await;

    // Upgrade u_plus_target and u_plus_follower to plus
    let conn = pool.connect().await.expect("conn");
    for id in [&u_plus_target.user.id, &u_plus_follower.user.id] {
        conn.execute(
            "UPDATE users SET plan_tier = 'plus' WHERE id = ?1;",
            [id.clone()],
        )
        .await
        .expect("upgrade plus");
    }

    // u_free_1 keeps sharing disabled -> public & follow return 404
    let (status, free1_me) = send_json(
        &app,
        Method::GET,
        "/v1/status/me",
        Some(&u_free_1.access_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let free1_slug = free1_me["share_slug"].as_str().expect("slug").to_owned();

    let (status, _) = send_json(
        &app,
        Method::GET,
        &format!("/v1/status/public/{free1_slug}"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Enable sharing on u_free_1 and u_plus_target
    for tok in [&u_free_1.access_token, &u_plus_target.access_token] {
        let (status, _) = send_json(
            &app,
            Method::PUT,
            "/v1/status/me",
            Some(tok),
            Some(json!({
                "curtain_state": "open",
                "battery_level": 4,
                "preset_message_code": "available",
                "is_sharing_enabled": true
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }

    let (_, pt_me) = send_json(
        &app,
        Method::GET,
        "/v1/status/me",
        Some(&u_plus_target.access_token),
        None,
    )
    .await;
    let pt_slug = pt_me["share_slug"].as_str().expect("pt slug").to_owned();

    // Self-follow -> 409
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/status/following",
        Some(&u_free_1.access_token),
        Some(json!({ "share_slug": free1_slug, "nickname": "自分" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // u_free_2 follows u_free_1 -> 201
    let (status, follow_item) = send_json(
        &app,
        Method::POST,
        "/v1/status/following",
        Some(&u_free_2.access_token),
        Some(json!({ "share_slug": free1_slug, "nickname": "友人1" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let follow_id = follow_item["id"].as_str().expect("id").to_owned();

    // Duplicate follow -> 409
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/status/following",
        Some(&u_free_2.access_token),
        Some(json!({ "share_slug": free1_slug, "nickname": "友人1別名" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // u_free_2 (free tier, limit 1) tries to follow a 2nd user (u_plus_target) -> 403
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/status/following",
        Some(&u_free_2.access_token),
        Some(json!({ "share_slug": pt_slug, "nickname": "極さん" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // u_plus_follower tries to follow u_free_1 (already has 1 follower, free target cap = 1) -> 403
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/status/following",
        Some(&u_plus_follower.access_token),
        Some(json!({ "share_slug": free1_slug, "nickname": "無料さん" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Non-owner cannot DELETE follow_id -> 404; owner can -> 204
    let (status, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/v1/status/following/{follow_id}"),
        Some(&u_free_1.access_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/v1/status/following/{follow_id}"),
        Some(&u_free_2.access_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Plus follower can follow 5 distinct sharing users, 6th returns 403
    for idx in 0..6 {
        let target = register_email_user(&app, &mailer, &format!("t{idx}@example.com"), None).await;
        let (_, t_me) = send_json(
            &app,
            Method::PUT,
            "/v1/status/me",
            Some(&target.access_token),
            Some(json!({
                "curtain_state": "lowered",
                "battery_level": 3,
                "preset_message_code": "resting",
                "is_sharing_enabled": true
            })),
        )
        .await;
        let t_slug = t_me["share_slug"].as_str().expect("slug").to_owned();
        let (status, _) = send_json(
            &app,
            Method::POST,
            "/v1/status/following",
            Some(&u_plus_follower.access_token),
            Some(json!({ "share_slug": t_slug, "nickname": format!("相手{idx}") })),
        )
        .await;
        if idx < 5 {
            assert_eq!(status, StatusCode::CREATED);
        } else {
            assert_eq!(status, StatusCode::FORBIDDEN);
        }
    }
}
