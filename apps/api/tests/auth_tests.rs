use std::{
    collections::VecDeque,
    io,
    sync::{
        Arc, Mutex, Once,
        atomic::{AtomicI64, Ordering},
    },
};

use async_trait::async_trait;
use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{Method, Request, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use http_body_util::BodyExt;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use libsql::params;
use ring::{
    rand::SystemRandom,
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair},
};
use serde::Serialize;
use serde_json::{Value, json};
use tobari_api::{
    build_router, clock::Clock, config::AppConfig, db::DbPool, mailer::EmailSender,
    migrations::run_migrations, routes::auth::AuthSessionResponse, state::AppState,
};
use tokio::{net::TcpListener, task::JoinHandle};
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;
use tracing_subscriber::fmt::MakeWriter;
use zeroize::Zeroizing;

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

struct MockClock(AtomicI64);

impl MockClock {
    fn new(unix_secs: i64) -> Self {
        Self(AtomicI64::new(unix_secs))
    }

    fn advance(&self, delta_secs: i64) {
        self.0.fetch_add(delta_secs, Ordering::SeqCst);
    }
}

impl Clock for MockClock {
    fn now_unix_secs(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

#[derive(Clone, Default)]
struct CapturingMailer {
    sent: Arc<Mutex<Vec<(String, String)>>>,
}

impl CapturingMailer {
    fn take_last_token(&self) -> String {
        let guard = self.sent.lock().expect("mailer lock");
        let (_, url) = guard.last().expect("at least one sent email");
        url.split("token=").nth(1).expect("token query").to_owned()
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

struct MockOidcHarness {
    base_url: String,
    ec_encoding_key: EncodingKey,
    ec_pem: String,
    kid: String,
    revoke_statuses: Arc<Mutex<VecDeque<StatusCode>>>,
    revoke_calls: Arc<Mutex<Vec<String>>>,
    token_calls: Arc<Mutex<Vec<String>>>,
    _server: JoinHandle<()>,
}

#[derive(Clone)]
struct MockOidcState {
    jwks_json: Value,
    revoke_statuses: Arc<Mutex<VecDeque<StatusCode>>>,
    revoke_calls: Arc<Mutex<Vec<String>>>,
    token_calls: Arc<Mutex<Vec<String>>>,
}

impl MockOidcHarness {
    async fn start() -> Self {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
            .expect("generate ec pkcs8");
        let key_pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
                .expect("parse ec keypair");
        let pub_bytes = key_pair.public_key().as_ref();
        assert_eq!(pub_bytes.len(), 65);
        let x = URL_SAFE_NO_PAD.encode(&pub_bytes[1..33]);
        let y = URL_SAFE_NO_PAD.encode(&pub_bytes[33..65]);
        let kid = "test-ec-kid-1".to_owned();

        let ec_b64 = STANDARD.encode(pkcs8.as_ref());
        let ec_pem = format!(
            "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
            ec_b64
        );
        let ec_encoding_key = EncodingKey::from_ec_pem(ec_pem.as_bytes()).expect("ec encoding key");

        let jwks_json = json!({
            "keys": [
                {
                    "kty": "EC",
                    "crv": "P-256",
                    "alg": "ES256",
                    "use": "sig",
                    "kid": kid,
                    "x": x,
                    "y": y
                }
            ]
        });

        let revoke_statuses = Arc::new(Mutex::new(VecDeque::new()));
        let revoke_calls = Arc::new(Mutex::new(Vec::new()));
        let token_calls = Arc::new(Mutex::new(Vec::new()));

        let state = MockOidcState {
            jwks_json,
            revoke_statuses: Arc::clone(&revoke_statuses),
            revoke_calls: Arc::clone(&revoke_calls),
            token_calls: Arc::clone(&token_calls),
        };

        let router = Router::new()
            .route(
                "/jwks",
                get(|State(st): State<MockOidcState>| async move { Json(st.jwks_json) }),
            )
            .route(
                "/apple/token",
                post(|State(st): State<MockOidcState>, body: String| async move {
                    st.token_calls.lock().expect("token lock").push(body);
                    (
                        StatusCode::OK,
                        Json(json!({
                            "access_token": "apple_at_unused",
                            "refresh_token": "apple_rt_secret_987654321",
                            "token_type": "Bearer",
                            "expires_in": 3600
                        })),
                    )
                }),
            )
            .route(
                "/apple/revoke",
                post(|State(st): State<MockOidcState>, body: String| async move {
                    st.revoke_calls.lock().expect("revoke lock").push(body);
                    let status = st
                        .revoke_statuses
                        .lock()
                        .expect("status lock")
                        .pop_front()
                        .unwrap_or(StatusCode::OK);
                    status.into_response()
                }),
            )
            .with_state(state);

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock oidc");
        let addr = listener.local_addr().expect("local addr");
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        Self {
            base_url: format!("http://{addr}"),
            ec_encoding_key,
            ec_pem,
            kid,
            revoke_statuses,
            revoke_calls,
            token_calls,
            _server: handle,
        }
    }

    fn sign_id_token(
        &self,
        iss: &str,
        aud: &str,
        sub: &str,
        exp: i64,
        email_verified: Option<bool>,
    ) -> String {
        #[derive(Serialize)]
        struct Claims<'a> {
            iss: &'a str,
            aud: &'a str,
            sub: &'a str,
            iat: i64,
            exp: i64,
            #[serde(skip_serializing_if = "Option::is_none")]
            email_verified: Option<bool>,
        }

        let mut header = Header::new(Algorithm::ES256);
        header.kid = Some(self.kid.clone());
        let claims = Claims {
            iss,
            aud,
            sub,
            iat: exp - 300,
            exp,
            email_verified,
        };
        encode(&header, &claims, &self.ec_encoding_key).expect("sign id token")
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
            .expect("request"),
        None => builder.body(Body::empty()).expect("request"),
    };

    let res = app.clone().oneshot(req).await.expect("response");
    let status = res.status();
    let bytes = res.into_body().collect().await.expect("collect").to_bytes();
    let parsed = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).expect("json body")
    };
    (status, parsed)
}

#[tokio::test]
async fn magic_link_session_trials_rotation_reuse_and_logout() {
    ensure_global_test_tracing();
    let pool = DbPool::in_memory().await.expect("db");
    run_migrations(&pool).await.expect("migrate");

    let clock = Arc::new(MockClock::new(1_795_530_000));
    let mailer = Arc::new(CapturingMailer::default());
    let config = Arc::new(AppConfig::for_test());
    let state =
        AppState::with_clock(pool.clone(), config, clock.clone()).with_mailer(mailer.clone());
    let app = build_router(state);

    // 1. Invalid email returns 400
    let (status, err) = send_json(
        &app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": "not-an-email" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["code"], "INVALID_INPUT");

    // 2. Valid email returns 202 and sends challenge
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": "  CalmUser@Example.COM " })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token1 = mailer.take_last_token();

    // 3. Exchange magic link token -> grants 3 hydrogen + 3 refine trials
    let (status, session1_val) = send_json(
        &app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({
            "provider": "email",
            "token": token1,
            "display_name": "とばり太郎"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let session1: AuthSessionResponse = serde_json::from_value(session1_val).expect("session1");
    assert_eq!(session1.token_type, "Bearer");
    assert_eq!(session1.user.auth_provider, "email");
    assert_eq!(session1.user.display_name.as_deref(), Some("とばり太郎"));
    assert_eq!(session1.user.trial_hydrogen_remaining, 3);
    assert_eq!(session1.user.trial_refine_remaining, 3);

    // 4. Replaying the same magic link token fails with 401
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({ "provider": "email", "token": token1 })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 5. Simulate trial consumption and verify returning user retains existing trial counts
    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "UPDATE users SET trial_hydrogen_remaining = 1, trial_refine_remaining = 2 WHERE id = ?1;",
        [session1.user.id.clone()],
    )
    .await
    .expect("update trials");

    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": "calmuser@example.com" })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token2 = mailer.take_last_token();

    let (status, session2_val) = send_json(
        &app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({ "provider": "email", "token": token2 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let session2: AuthSessionResponse = serde_json::from_value(session2_val).expect("session2");
    assert_eq!(session2.user.id, session1.user.id);
    assert_eq!(session2.user.trial_hydrogen_remaining, 1);
    assert_eq!(session2.user.trial_refine_remaining, 2);

    // 6. Expired magic link token (> 900s) is rejected
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": "calmuser@example.com" })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let expired_token = mailer.take_last_token();
    clock.advance(901);
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({ "provider": "email", "token": expired_token })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 7. Refresh rotation & reuse detection
    let (status, rotated_val) = send_json(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": session2.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rotated: AuthSessionResponse = serde_json::from_value(rotated_val).expect("rotated");
    assert_ne!(rotated.refresh_token, session2.refresh_token);

    // Reusing old token returns 401 AND invalidates the rotated token as well
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": session2.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": rotated.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": session1.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // 8. Fresh login + logout revokes the active refresh token
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/magic-link",
        None,
        Some(json!({ "email": "calmuser@example.com" })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token3 = mailer.take_last_token();
    let (status, session3_val) = send_json(
        &app,
        Method::POST,
        "/v1/auth/session",
        None,
        Some(json!({ "provider": "email", "token": token3 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let session3: AuthSessionResponse = serde_json::from_value(session3_val).expect("session3");

    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/logout",
        Some(&session3.access_token),
        Some(json!({ "refresh_token": session3.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = send_json(
        &app,
        Method::POST,
        "/v1/auth/refresh",
        None,
        Some(json!({ "refresh_token": session3.refresh_token })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn apple_and_google_oidc_and_delete_me_apple_revoke_and_zero_retention_logs() {
    ensure_global_test_tracing();
    let oidc = MockOidcHarness::start().await;
    let pool = DbPool::in_memory().await.expect("db");
    run_migrations(&pool).await.expect("migrate");

    let now = 1_795_530_000_i64;
    let clock = Arc::new(MockClock::new(now));
    let mailer = Arc::new(CapturingMailer::default());

    let mut cfg = AppConfig::for_test();
    cfg.apple_jwks_url = format!("{}/jwks", oidc.base_url);
    cfg.apple_token_url = format!("{}/apple/token", oidc.base_url);
    cfg.apple_revoke_url = format!("{}/apple/revoke", oidc.base_url);
    cfg.apple_client_ids = vec!["app.tobari.ios".to_owned()];
    cfg.apple_team_id = Some("TEAM123456".to_owned());
    cfg.apple_key_id = Some("KEY1234567".to_owned());
    cfg.apple_private_key_pem = Some(Zeroizing::new(oidc.ec_pem.clone()));
    cfg.google_jwks_url = format!("{}/jwks", oidc.base_url);
    cfg.google_client_ids = vec!["google-client-id.apps.googleusercontent.com".to_owned()];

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
        // Google wrong audience rejected
        let bad_google = oidc.sign_id_token(
            "https://accounts.google.com",
            "wrong-client-id",
            "google-sub-1",
            now + 300,
            Some(true),
        );
        let (status, _) = send_json(
            &app,
            Method::POST,
            "/v1/auth/session",
            None,
            Some(json!({ "provider": "google", "token": bad_google })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Google unverified email rejected
        let unverified_google = oidc.sign_id_token(
            "https://accounts.google.com",
            "google-client-id.apps.googleusercontent.com",
            "google-sub-1",
            now + 300,
            Some(false),
        );
        let (status, _) = send_json(
            &app,
            Method::POST,
            "/v1/auth/session",
            None,
            Some(json!({ "provider": "google", "token": unverified_google })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Google valid login succeeds
        let good_google = oidc.sign_id_token(
            "accounts.google.com",
            "google-client-id.apps.googleusercontent.com",
            "google-sub-valid",
            now + 300,
            Some(true),
        );
        let (status, google_session) = send_json(
            &app,
            Method::POST,
            "/v1/auth/session",
            None,
            Some(json!({ "provider": "google", "token": good_google })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(google_session["user"]["auth_provider"], "google");

        // Apple login with authorization_code encrypts refresh token
        let apple_id_token = oidc.sign_id_token(
            "https://appleid.apple.com",
            "app.tobari.ios",
            "apple-sub-0001",
            now + 300,
            None,
        );
        let (status, apple_val) = send_json(
            &app,
            Method::POST,
            "/v1/auth/session",
            None,
            Some(json!({
                "provider": "apple",
                "token": apple_id_token,
                "authorization_code": "apple_auth_code_xyz",
                "display_name": "林檎ユーザー"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let apple_session: AuthSessionResponse =
            serde_json::from_value(apple_val).expect("apple session");
        assert_eq!(oidc.token_calls.lock().expect("token calls").len(), 1);

        // Verify raw Apple refresh token is NOT stored in plaintext in SQLite
        let conn = pool.connect().await.expect("conn");
        let mut rows = conn
            .query(
                "SELECT apple_refresh_token_enc FROM users WHERE id = ?1;",
                [apple_session.user.id.clone()],
            )
            .await
            .expect("query apple enc");
        let enc: String = rows
            .next()
            .await
            .expect("next")
            .expect("row")
            .get(0)
            .expect("col");
        drop(rows);
        assert!(enc.starts_with("v1:"));
        assert!(!enc.contains("apple_rt_secret_987654321"));

        // Seed usage_quotas and tobari_statuses for this user to verify full purge
        conn.execute(
            "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
             VALUES (?1, 'daily', '2026-11-24', 2, 1);",
            params![format!("user:{}", apple_session.user.id)],
        )
        .await
        .expect("insert usage");
        conn.execute(
            "INSERT INTO tobari_statuses (user_id, share_slug) VALUES (?1, 'slug-apple-test-123456');",
            [apple_session.user.id.clone()],
        )
        .await
        .expect("insert status");

        // If Apple /auth/revoke fails (500), DELETE /v1/auth/me returns 502 and preserves user
        oidc.revoke_statuses
            .lock()
            .expect("statuses")
            .push_back(StatusCode::INTERNAL_SERVER_ERROR);
        let (status, err) = send_json(
            &app,
            Method::DELETE,
            "/v1/auth/me",
            Some(&apple_session.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(err["code"], "APPLE_REVOKE_FAILED");

        let mut still_rows = conn
            .query(
                "SELECT COUNT(*) FROM users WHERE id = ?1;",
                [apple_session.user.id.clone()],
            )
            .await
            .expect("count");
        let still_count: i64 = still_rows
            .next()
            .await
            .expect("next")
            .expect("row")
            .get(0)
            .expect("col");
        drop(still_rows);
        assert_eq!(still_count, 1);

        // Next DELETE /v1/auth/me succeeds (Apple /auth/revoke -> 200) and purges all records
        let (status, _) = send_json(
            &app,
            Method::DELETE,
            "/v1/auth/me",
            Some(&apple_session.access_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);

        {
            let revoke_calls = oidc.revoke_calls.lock().expect("revoke calls");
            assert_eq!(revoke_calls.len(), 2);
            assert!(revoke_calls[1].contains("token=apple_rt_secret_987654321"));
            assert!(revoke_calls[1].contains("token_type_hint=refresh_token"));
        }

        for (table, col, val) in [
            ("users", "id", apple_session.user.id.clone()),
            ("refresh_tokens", "user_id", apple_session.user.id.clone()),
            ("tobari_statuses", "user_id", apple_session.user.id.clone()),
            (
                "usage_quotas",
                "subject_key",
                format!("user:{}", apple_session.user.id),
            ),
        ] {
            let sql = format!("SELECT COUNT(*) FROM {table} WHERE {col} = ?1;");
            let mut count_rows = conn.query(&sql, [val]).await.expect("count query");
            let count: i64 = count_rows
                .next()
                .await
                .expect("next")
                .expect("row")
                .get(0)
                .expect("col");
            drop(count_rows);
            assert_eq!(count, 0, "expected 0 remaining rows in {table}");
        }

        // Also verify magic-link email & token never appear in logs
        let (status, _) = send_json(
            &app,
            Method::POST,
            "/v1/auth/magic-link",
            None,
            Some(json!({ "email": "secret-log-check@example.com" })),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let magic_tok = mailer.take_last_token();
        let (status, _) = send_json(
            &app,
            Method::POST,
            "/v1/auth/session",
            None,
            Some(json!({ "provider": "email", "token": magic_tok })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        let log_text = String::from_utf8_lossy(&log_buf.0.lock().expect("logs")).into_owned();
        assert!(!log_text.contains("secret-log-check@example.com"));
        assert!(!log_text.contains(&magic_tok));
        assert!(!log_text.contains("apple_rt_secret_987654321"));
        assert!(!log_text.contains(&apple_session.access_token));
        assert!(!log_text.contains(&apple_session.refresh_token));
        assert!(!log_text.contains(&apple_id_token));
    }
    .with_subscriber(subscriber)
    .await;
}
