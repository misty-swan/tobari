use std::{
    io,
    sync::{
        Arc, Mutex, Once,
        atomic::{AtomicI64, Ordering},
    },
};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, State},
    http::{HeaderMap, Method, Request, StatusCode, header},
    routing::{get, post},
};
use http_body_util::BodyExt;
use libsql::params;
use serde_json::{Value, json};
use tobari_api::{
    auth::encode_access_token,
    billing::sign_stripe_webhook_payload,
    build_router,
    clock::Clock,
    config::AppConfig,
    db::DbPool,
    llm::types::{ModelTier, RefineResponse, SseMetaEvent, SseReplyResultEvent},
    migrations::run_migrations,
    quota::QuotaResponse,
    routes::status::MyStatusResponse,
    state::AppState,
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

#[derive(Clone, Debug)]
struct RecordedStripeRequest {
    method: String,
    path: String,
    auth: Option<String>,
    form_body: String,
}

#[derive(Clone, Default)]
struct MockStripeState {
    requests: Arc<Mutex<Vec<RecordedStripeRequest>>>,
    subscription_payload: Arc<Mutex<Value>>,
}

struct MockStripeServer {
    base_url: String,
    state: MockStripeState,
    _server: JoinHandle<()>,
}

impl MockStripeServer {
    async fn start(initial_subscription: Value) -> Self {
        let state = MockStripeState {
            requests: Arc::new(Mutex::new(Vec::new())),
            subscription_payload: Arc::new(Mutex::new(initial_subscription)),
        };

        let router = Router::new()
            .route(
                "/v1/checkout/sessions",
                post(
                    |State(st): State<MockStripeState>, headers: HeaderMap, body: String| async move {
                        let auth = headers
                            .get(header::AUTHORIZATION)
                            .and_then(|v| v.to_str().ok())
                            .map(str::to_owned);
                        st.requests.lock().expect("lock").push(RecordedStripeRequest {
                            method: "POST".to_owned(),
                            path: "/v1/checkout/sessions".to_owned(),
                            auth,
                            form_body: body,
                        });
                        Json(json!({
                            "id": "cs_test_123",
                            "url": "https://checkout.stripe.com/c/pay/cs_test_123"
                        }))
                    },
                ),
            )
            .route(
                "/v1/billing_portal/sessions",
                post(
                    |State(st): State<MockStripeState>, headers: HeaderMap, body: String| async move {
                        let auth = headers
                            .get(header::AUTHORIZATION)
                            .and_then(|v| v.to_str().ok())
                            .map(str::to_owned);
                        st.requests.lock().expect("lock").push(RecordedStripeRequest {
                            method: "POST".to_owned(),
                            path: "/v1/billing_portal/sessions".to_owned(),
                            auth,
                            form_body: body,
                        });
                        Json(json!({
                            "id": "bps_test_123",
                            "url": "https://billing.stripe.com/p/session/bps_test_123"
                        }))
                    },
                ),
            )
            .route(
                "/v1/subscriptions/{sub_id}",
                get(
                    |State(st): State<MockStripeState>,
                     Path(sub_id): Path<String>,
                     headers: HeaderMap| async move {
                        let auth = headers
                            .get(header::AUTHORIZATION)
                            .and_then(|v| v.to_str().ok())
                            .map(str::to_owned);
                        st.requests.lock().expect("lock").push(RecordedStripeRequest {
                            method: "GET".to_owned(),
                            path: format!("/v1/subscriptions/{sub_id}"),
                            auth,
                            form_body: String::new(),
                        });
                        let payload = st.subscription_payload.lock().expect("lock").clone();
                        Json(payload)
                    },
                ),
            )
            .with_state(state.clone());

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, router)
                .await
                .expect("serve mock stripe");
        });

        Self {
            base_url: format!("http://{addr}"),
            state,
            _server: server,
        }
    }
}

#[derive(Clone, Default)]
struct MockGeminiState {
    models_called: Arc<Mutex<Vec<String>>>,
}

struct MockGeminiServer {
    base_url: String,
    state: MockGeminiState,
    _server: JoinHandle<()>,
}

impl MockGeminiServer {
    async fn start() -> Self {
        let state = MockGeminiState::default();
        let router = Router::new()
            .route(
                "/v1beta/models/{model_and_action}",
                post(
                    |State(st): State<MockGeminiState>,
                     Path(model_and_action): Path<String>,
                     Json(body): Json<Value>| async move {
                        let model = model_and_action
                            .split(':')
                            .next()
                            .unwrap_or(&model_and_action)
                            .to_owned();
                        st.models_called.lock().expect("lock").push(model);
                        let title = body
                            .pointer("/generationConfig/responseJsonSchema/title")
                            .and_then(Value::as_str)
                            .unwrap_or("");

                        let response_json = match title {
                            "TobariFilterResponse" => json!({
                                "urgency": "medium",
                                "summary": "スケジュール調整の確認連絡です。",
                                "detected_relationship": "colleague",
                                "comfort_note": "落ち着いて返答できます。"
                            }),
                            "TobariReplyResponse" => json!({
                                "replies": {
                                    "polite": { "text": "ご連絡ありがとうございます。確認のうえお返事いたします。", "note": "丁寧な返信" },
                                    "soft": { "text": "連絡ありがとう！予定を見てまた返すね。", "note": "やわらかめ" },
                                    "hold": { "text": "確認しました。少し整理してからお返事しますね。", "note": "保留" }
                                }
                            }),
                            "TobariCombinedResponse" => json!({
                                "urgency": "medium",
                                "summary": "スケジュール調整の確認連絡です。",
                                "detected_relationship": "colleague",
                                "comfort_note": "落ち着いて返答できます。",
                                "replies": {
                                    "polite": { "text": "ご連絡ありがとうございます。確認のうえお返事いたします。", "note": "丁寧な返信" },
                                    "soft": { "text": "連絡ありがとう！予定を見てまた返すね。", "note": "やわらかめ" },
                                    "hold": { "text": "確認しました。少し整理してからお返事しますね。", "note": "保留" }
                                }
                            }),
                            _ => json!({
                                "text": "ご確認ありがとうございます。少しお時間をいただけますでしょうか。",
                                "note": "調整済み"
                            }),
                        };

                        Json(json!({
                            "candidates": [{
                                "finishReason": "STOP",
                                "content": {
                                    "parts": [{ "text": response_json.to_string() }]
                                }
                            }]
                        }))
                    },
                ),
            )
            .with_state(state.clone());

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, router)
                .await
                .expect("serve mock gemini");
        });

        Self {
            base_url: format!("http://{addr}"),
            state,
            _server: server,
        }
    }
}

async fn setup_env(
    stripe_base_url: &str,
    gemini_base_url: &str,
    now_unix: i64,
) -> (AppState, DbPool, Arc<MockClock>, AppConfig) {
    ensure_global_test_tracing();

    let pool = DbPool::in_memory().await.expect("connect");
    run_migrations(&pool).await.expect("migrate");

    let mut cfg = AppConfig::for_test();
    cfg.gemini_api_base_url = gemini_base_url.to_owned();
    cfg.stripe_api_base_url = stripe_base_url.to_owned();
    cfg.stripe_secret_key = Some(Zeroizing::new("sk_test_mock_secret".to_owned()));
    cfg.stripe_webhook_secret = Some(Zeroizing::new("whsec_mock_webhook_secret".to_owned()));
    cfg.stripe_price_id_monthly = Some("price_monthly_580".to_owned());
    cfg.stripe_price_id_yearly = Some("price_yearly_4800".to_owned());
    cfg.cleanup_bearer_token = Some(Zeroizing::new(
        "cleanup-secret-token-at-least-32b".to_owned(),
    ));

    let clock = Arc::new(MockClock::new(now_unix));
    let state = AppState::with_clock(pool.clone(), Arc::new(cfg.clone()), clock.clone());
    (state, pool, clock, cfg)
}

async fn seed_user(pool: &DbPool, id: &str, plan_tier: &str) {
    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "INSERT INTO users (id, auth_provider, provider_subject, plan_tier, trial_hydrogen_remaining, trial_refine_remaining)
         VALUES (?1, 'email', ?2, ?3, 3, 3);",
        params![id, format!("subj_{id}"), plan_tier],
    )
    .await
    .expect("seed user");
}

fn issue_jwt(user_id: &str, cfg: &AppConfig, now_unix: i64) -> String {
    encode_access_token(
        user_id,
        &cfg.jwt_secret,
        now_unix,
        cfg.access_token_ttl_secs,
    )
    .expect("jwt")
}

struct ParsedSseEvent {
    event: String,
    data: Value,
}

fn parse_sse_frames(raw: &str) -> Vec<ParsedSseEvent> {
    raw.split("\n\n")
        .filter_map(|frame| {
            let mut event = None;
            let mut data_lines = Vec::new();
            for line in frame.lines() {
                if let Some(ev) = line.strip_prefix("event:") {
                    event = Some(ev.trim().to_owned());
                } else if let Some(d) = line.strip_prefix("data:") {
                    data_lines.push(d.trim());
                }
            }
            let event_name = event?;
            let joined = data_lines.join("\n");
            let data = serde_json::from_str(&joined).ok()?;
            Some(ParsedSseEvent {
                event: event_name,
                data,
            })
        })
        .collect()
}

// ----------------------------------------------------------------------------
// 1. Checkout & Customer Portal flows + validation + 409 / 404 guards
// ----------------------------------------------------------------------------
#[tokio::test]
async fn stripe_checkout_and_portal_flows() {
    let now = 1_795_521_600;
    let mock_stripe = MockStripeServer::start(json!({})).await;
    let mock_gemini = MockGeminiServer::start().await;
    let (state, pool, _, cfg) = setup_env(&mock_stripe.base_url, &mock_gemini.base_url, now).await;

    seed_user(&pool, "u_checkout", "free").await;
    let jwt = issue_jwt("u_checkout", &cfg, now);
    let app = build_router(state);

    // Unauthenticated -> 401
    let res_unauth = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/checkout")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "plan_interval": "monthly",
                        "success_url": "http://localhost:5173/musubi?billing=success",
                        "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_unauth.status(), StatusCode::UNAUTHORIZED);

    // Foreign redirect URL -> 400
    let res_foreign = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/checkout")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "plan_interval": "monthly",
                        "success_url": "https://evil.example.com/ok",
                        "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_foreign.status(), StatusCode::BAD_REQUEST);

    // Portal before any Stripe subscription -> 404
    let res_portal_404 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/portal")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "return_url": "http://localhost:5173/musubi?billing=portal_return"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_portal_404.status(), StatusCode::NOT_FOUND);

    // Checkout yearly -> 200 and sends yearly price & metadata
    let res_yearly = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/checkout")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "plan_interval": "yearly",
                        "success_url": "http://localhost:5173/musubi?billing=success",
                        "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_yearly.status(), StatusCode::OK);
    let body_yearly: Value = serde_json::from_slice(
        &res_yearly
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(
        body_yearly["checkout_url"],
        "https://checkout.stripe.com/c/pay/cs_test_123"
    );

    {
        let reqs = mock_stripe.state.requests.lock().expect("lock");
        assert_eq!(reqs.len(), 1);
        assert_eq!(reqs[0].method, "POST");
        assert_eq!(reqs[0].path, "/v1/checkout/sessions");
        assert_eq!(reqs[0].auth.as_deref(), Some("Bearer sk_test_mock_secret"));
        assert!(reqs[0].form_body.contains("price_yearly_4800"));
        assert!(reqs[0].form_body.contains("client_reference_id=u_checkout"));
        assert!(
            reqs[0]
                .form_body
                .contains("metadata%5Buser_id%5D=u_checkout")
        );
    }

    // Seed a canceled historical Stripe customer and verify customer reuse on re-subscribe
    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "INSERT INTO subscriptions (id, user_id, billing_provider, external_customer_id, external_subscription_id, status, current_period_end)
         VALUES ('sub_hist', 'u_checkout', 'stripe', 'cus_existing_999', 'sub_hist_ext', 'canceled', '2026-01-01T00:00:00.000Z');",
        (),
    )
    .await
    .expect("seed old sub");

    let res_monthly = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/checkout")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "plan_interval": "monthly",
                        "success_url": "http://localhost:5173/musubi?billing=success",
                        "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_monthly.status(), StatusCode::OK);
    {
        let reqs = mock_stripe.state.requests.lock().expect("lock");
        assert!(reqs[1].form_body.contains("price_monthly_580"));
        assert!(reqs[1].form_body.contains("customer=cus_existing_999"));
    }

    // Portal now succeeds for that Stripe customer -> 200
    let res_portal_200 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/portal")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "return_url": "http://localhost:5173/musubi?billing=portal_return"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_portal_200.status(), StatusCode::OK);
    let portal_json: Value = serde_json::from_slice(
        &res_portal_200
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(
        portal_json["portal_url"],
        "https://billing.stripe.com/p/session/bps_test_123"
    );

    // Active subscription -> checkout returns 409 ALREADY_SUBSCRIBED
    conn.execute(
        "UPDATE subscriptions SET status = 'active', current_period_end = '2026-12-31T00:00:00.000Z' WHERE id = 'sub_hist';",
        (),
    )
    .await
    .expect("activate");

    let res_409 = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/billing/checkout")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "plan_interval": "monthly",
                        "success_url": "http://localhost:5173/musubi?billing=success",
                        "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                    })
                    .to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_409.status(), StatusCode::CONFLICT);
    let err_409: Value =
        serde_json::from_slice(&res_409.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err_409["code"], "ALREADY_SUBSCRIBED");
}

// ----------------------------------------------------------------------------
// 2. Stripe Webhook signature, lifecycle, idempotency, multi-provider & deleted user
// ----------------------------------------------------------------------------
#[tokio::test]
async fn stripe_webhook_lifecycle_idempotency_and_multiprovider() {
    let now = 1_795_521_600;
    let future_end = now + 30 * 86_400;
    let mock_stripe = MockStripeServer::start(json!({
        "id": "sub_stripe_live_1",
        "customer": "cus_stripe_1",
        "status": "active",
        "current_period_end": future_end,
        "metadata": { "user_id": "u_wh" }
    }))
    .await;
    let mock_gemini = MockGeminiServer::start().await;
    let (state, pool, _, cfg) = setup_env(&mock_stripe.base_url, &mock_gemini.base_url, now).await;

    seed_user(&pool, "u_wh", "free").await;
    let jwt = issue_jwt("u_wh", &cfg, now);
    let wh_secret = "whsec_mock_webhook_secret";
    let app = build_router(state);

    // Invalid signature -> 400
    let bad_payload = json!({
        "id": "evt_bad_sig",
        "type": "checkout.session.completed",
        "data": { "object": {} }
    })
    .to_string();
    let res_bad_sig = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header("stripe-signature", format!("t={now},v1=deadbeef"))
                .body(Body::from(bad_payload.clone()))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_bad_sig.status(), StatusCode::BAD_REQUEST);

    // Stale timestamp (>300s) -> 400
    let stale_sig = sign_stripe_webhook_payload(wh_secret, now - 301, bad_payload.as_bytes());
    let res_stale = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header("stripe-signature", stale_sig)
                .body(Body::from(bad_payload))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_stale.status(), StatusCode::BAD_REQUEST);

    // Valid checkout.session.completed -> upgrades user to plus
    let checkout_evt = json!({
        "id": "evt_checkout_1",
        "type": "checkout.session.completed",
        "data": {
            "object": {
                "id": "cs_1",
                "mode": "subscription",
                "client_reference_id": "u_wh",
                "customer": "cus_stripe_1",
                "subscription": "sub_stripe_live_1"
            }
        }
    })
    .to_string();
    let sig_checkout = sign_stripe_webhook_payload(wh_secret, now, checkout_evt.as_bytes());
    let res_checkout = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header("stripe-signature", sig_checkout.clone())
                .body(Body::from(checkout_evt.clone()))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_checkout.status(), StatusCode::OK);

    // Duplicate replay of evt_checkout_1 -> 200 idempotently (no extra Stripe GET)
    let before_reqs = mock_stripe.state.requests.lock().expect("lock").len();
    let res_replay = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header("stripe-signature", sig_checkout)
                .body(Body::from(checkout_evt))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_replay.status(), StatusCode::OK);
    assert_eq!(
        mock_stripe.state.requests.lock().expect("lock").len(),
        before_reqs
    );

    // Verify quota & status reflect plus tier
    let res_quota = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_quota.status(), StatusCode::OK);
    let quota: QuotaResponse =
        serde_json::from_slice(&res_quota.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(quota.daily_limit, None);

    let res_status = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/status/me")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    let status_dto: MyStatusResponse = serde_json::from_slice(
        &res_status
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(status_dto.max_followers, 5);

    // customer.subscription.updated (past_due) -> downgrades to free
    let past_due_evt = json!({
        "id": "evt_sub_past_due",
        "type": "customer.subscription.updated",
        "data": {
            "object": {
                "id": "sub_stripe_live_1",
                "customer": "cus_stripe_1",
                "status": "past_due",
                "current_period_end": future_end
            }
        }
    })
    .to_string();
    let res_pd = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header(
                    "stripe-signature",
                    sign_stripe_webhook_payload(wh_secret, now, past_due_evt.as_bytes()),
                )
                .body(Body::from(past_due_evt))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_pd.status(), StatusCode::OK);

    let res_quota_free = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    let quota_free: QuotaResponse = serde_json::from_slice(
        &res_quota_free
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(quota_free.daily_limit, Some(3));

    // Renewed via invoice.paid -> restores plus
    let paid_evt = json!({
        "id": "evt_inv_paid",
        "type": "invoice.paid",
        "data": {
            "object": {
                "customer": "cus_stripe_1",
                "subscription": "sub_stripe_live_1",
                "lines": { "data": [{ "period": { "end": future_end + 30 * 86_400 } }] }
            }
        }
    })
    .to_string();
    let res_paid = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header(
                    "stripe-signature",
                    sign_stripe_webhook_payload(wh_secret, now, paid_evt.as_bytes()),
                )
                .body(Body::from(paid_evt))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_paid.status(), StatusCode::OK);

    // Multi-provider protection: add active app_store sub, then cancel Stripe -> user stays plus!
    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "INSERT INTO subscriptions (id, user_id, billing_provider, external_customer_id, external_subscription_id, status, current_period_end)
         VALUES ('sub_ios_1', 'u_wh', 'app_store', 'rc_1', 'ios_tx_1', 'active', '2027-01-01T00:00:00.000Z');",
        (),
    )
    .await
    .expect("insert ios sub");

    let cancel_evt = json!({
        "id": "evt_sub_cancel",
        "type": "customer.subscription.deleted",
        "data": {
            "object": {
                "id": "sub_stripe_live_1",
                "customer": "cus_stripe_1",
                "status": "canceled",
                "current_period_end": future_end
            }
        }
    })
    .to_string();
    let res_cancel = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header(
                    "stripe-signature",
                    sign_stripe_webhook_payload(wh_secret, now, cancel_evt.as_bytes()),
                )
                .body(Body::from(cancel_evt))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_cancel.status(), StatusCode::OK);

    let res_status_still_plus = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/status/me")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    let still_plus: MyStatusResponse = serde_json::from_slice(
        &res_status_still_plus
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(still_plus.max_followers, 5);

    // Now expire the app_store sub and resend a Stripe cancel -> user downgrades to free
    conn.execute(
        "UPDATE subscriptions SET status = 'expired' WHERE id = 'sub_ios_1';",
        (),
    )
    .await
    .expect("expire ios");
    let cancel_evt_2 = json!({
        "id": "evt_sub_cancel_2",
        "type": "customer.subscription.deleted",
        "data": {
            "object": {
                "id": "sub_stripe_live_1",
                "customer": "cus_stripe_1",
                "status": "canceled",
                "current_period_end": future_end
            }
        }
    })
    .to_string();
    let res_cancel_2 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header(
                    "stripe-signature",
                    sign_stripe_webhook_payload(wh_secret, now, cancel_evt_2.as_bytes()),
                )
                .body(Body::from(cancel_evt_2))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_cancel_2.status(), StatusCode::OK);

    let res_status_free = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/status/me")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    let downgraded: MyStatusResponse = serde_json::from_slice(
        &res_status_free
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(downgraded.max_followers, 1);

    // Webhook for deleted/non-existent user returns 200 cleanly
    let ghost_evt = json!({
        "id": "evt_deleted_user",
        "type": "customer.subscription.updated",
        "data": {
            "object": {
                "id": "sub_ghost",
                "customer": "cus_ghost",
                "status": "active",
                "current_period_end": future_end,
                "metadata": { "user_id": "u_deleted_already" }
            }
        }
    })
    .to_string();
    let res_ghost = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/webhooks/stripe")
                .header(
                    "stripe-signature",
                    sign_stripe_webhook_payload(wh_secret, now, ghost_evt.as_bytes()),
                )
                .body(Body::from(ghost_evt))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_ghost.status(), StatusCode::OK);
}

// ----------------------------------------------------------------------------
// 3. Fair-use combined (filter + refine) daily 50 & monthly 500 + JST rollover
// ----------------------------------------------------------------------------
#[tokio::test]
async fn fair_use_combined_daily_50_and_monthly_500_switches_filter_and_refine() {
    // 2026-11-24T12:00:00Z = 2026-11-24 21:00:00 JST
    let now = 1_795_521_600;
    let mock_stripe = MockStripeServer::start(json!({})).await;
    let mock_gemini = MockGeminiServer::start().await;
    let (state, pool, clock, cfg) =
        setup_env(&mock_stripe.base_url, &mock_gemini.base_url, now).await;

    seed_user(&pool, "u_fair_daily", "plus").await;
    seed_user(&pool, "u_fair_monthly", "plus").await;

    let conn = pool.connect().await.expect("conn");
    // Daily sum = 35 + 14 = 49 (just below 50)
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
         VALUES ('user:u_fair_daily', 'daily', '2026-11-24', 35, 14),
                ('user:u_fair_daily', 'monthly', '2026-11', 35, 14);",
        (),
    )
    .await
    .expect("seed daily 49");

    // Monthly sum = 420 + 80 = 500, daily = 0
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
         VALUES ('user:u_fair_monthly', 'daily', '2026-11-24', 0, 0),
                ('user:u_fair_monthly', 'monthly', '2026-11', 420, 80);",
        (),
    )
    .await
    .expect("seed monthly 500");

    let app = build_router(state);
    let jwt_daily = issue_jwt("u_fair_daily", &cfg, now);
    let jwt_monthly = issue_jwt("u_fair_monthly", &cfg, now);

    // At 49: refine still uses hydrogen and bumps daily sum to 50
    let refine_body = json!({
        "summary": "日程調整の連絡です。",
        "current_reply": "確認してお返事いたします。",
        "relationship": "colleague",
        "adjustment": "shorter"
    });
    let res_ref_49 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_daily}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(refine_body.to_string()))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_ref_49.status(), StatusCode::OK);
    let dto_49: RefineResponse = serde_json::from_slice(
        &res_ref_49
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(dto_49.model_tier, ModelTier::Hydrogen);

    // Now at 50: GET /v1/tobari/quota reports fair_use_active = true
    let res_quota_50 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_daily}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    let q50: QuotaResponse = serde_json::from_slice(
        &res_quota_50
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert!(q50.fair_use_active);

    // Both filter and refine silently switch to flash_lite without error
    let boundary = "----fairUseBoundary";
    let multipart = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\n会議の件です\r\n--{boundary}--\r\n"
    );
    let res_filter_50 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_daily}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(multipart.clone()))
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_filter_50.status(), StatusCode::OK);
    let sse_bytes = res_filter_50
        .into_body()
        .collect()
        .await
        .expect("b")
        .to_bytes();
    let events = parse_sse_frames(std::str::from_utf8(&sse_bytes).expect("utf8"));
    assert_eq!(events[0].event, "meta");
    assert_eq!(events[2].event, "reply_result");
    let meta: SseMetaEvent = serde_json::from_value(events[0].data.clone()).expect("meta");
    let reply: SseReplyResultEvent = serde_json::from_value(events[2].data.clone()).expect("reply");
    assert!(meta.fair_use_active);
    assert_eq!(reply.model_tier, ModelTier::FlashLite);
    assert!(!reply.fallback);
    assert_eq!(
        mock_gemini
            .state
            .models_called
            .lock()
            .expect("lock")
            .last()
            .map(String::as_str),
        Some("gemini-3.5-flash-lite")
    );

    let res_ref_50 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_daily}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(refine_body.to_string()))
                .expect("req"),
        )
        .await
        .expect("res");
    let dto_50: RefineResponse = serde_json::from_slice(
        &res_ref_50
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(dto_50.model_tier, ModelTier::FlashLite);
    assert!(!dto_50.fallback);

    // Monthly 500 user (daily 0) also switches filter + refine to flash_lite
    let res_ref_monthly = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_monthly}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(refine_body.to_string()))
                .expect("req"),
        )
        .await
        .expect("res");
    let dto_monthly: RefineResponse = serde_json::from_slice(
        &res_ref_monthly
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(dto_monthly.model_tier, ModelTier::FlashLite);

    // Advance clock +4 hours -> 2026-11-25 01:00 JST (new day, same month):
    // u_fair_daily resets and resumes Hydrogen!
    clock.advance(4 * 3_600);
    let jwt_daily_next = issue_jwt("u_fair_daily", &cfg, clock.now_unix_secs());
    let res_ref_next_day = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_daily_next}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(refine_body.to_string()))
                .expect("req"),
        )
        .await
        .expect("res");
    let dto_next_day: RefineResponse = serde_json::from_slice(
        &res_ref_next_day
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(dto_next_day.model_tier, ModelTier::Hydrogen);

    // u_fair_monthly is still capped in 2026-11, then resets in 2026-12 (+7 days)
    clock.advance(7 * 86_400);
    let jwt_monthly_dec = issue_jwt("u_fair_monthly", &cfg, clock.now_unix_secs());
    let res_ref_dec = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_monthly_dec}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(refine_body.to_string()))
                .expect("req"),
        )
        .await
        .expect("res");
    let dto_dec: RefineResponse = serde_json::from_slice(
        &res_ref_dec
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(dto_dec.model_tier, ModelTier::Hydrogen);
}

// ----------------------------------------------------------------------------
// 4. Periodic cleanup endpoint & retention guarantees
// ----------------------------------------------------------------------------
#[tokio::test]
async fn periodic_cleanup_deletes_expired_records_and_enforces_auth() {
    // 2026-11-24T12:00:00Z -> JST 2026-11-24
    let now = 1_795_521_600;
    let mock_stripe = MockStripeServer::start(json!({})).await;
    let mock_gemini = MockGeminiServer::start().await;
    let (state, pool, _, _) = setup_env(&mock_stripe.base_url, &mock_gemini.base_url, now).await;
    seed_user(&pool, "u_clean", "free").await;

    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "INSERT INTO guest_ip_buckets (ip_hash, period_key, request_count)
         VALUES ('ip_yesterday', '2026-11-23', 4),
                ('ip_today', '2026-11-24', 2);",
        (),
    )
    .await
    .expect("seed ip buckets");

    conn.execute(
        "INSERT INTO auth_challenges (id, email_hash, token_hash, expires_at, consumed_at)
         VALUES ('ch_expired', 'eh1', 'th1', '2026-11-24T11:00:00.000Z', NULL),
                ('ch_consumed', 'eh2', 'th2', '2026-11-24T13:00:00.000Z', '2026-11-24T11:50:00.000Z'),
                ('ch_active', 'eh3', 'th3', '2026-11-24T12:15:00.000Z', NULL);",
        (),
    )
    .await
    .expect("seed challenges");

    conn.execute(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at)
         VALUES ('rt_expired', 'u_clean', 'rth1', '2026-11-24T11:59:59.000Z', NULL),
                ('rt_revoked_old', 'u_clean', 'rth2', '2026-12-20T00:00:00.000Z', '2026-11-23T11:00:00.000Z'),
                ('rt_revoked_recent', 'u_clean', 'rth3', '2026-12-20T00:00:00.000Z', '2026-11-24T11:30:00.000Z'),
                ('rt_active', 'u_clean', 'rth4', '2026-12-20T00:00:00.000Z', NULL);",
        (),
    )
    .await
    .expect("seed refresh tokens");

    let app = build_router(state);

    // Wrong bearer token -> 401
    let res_401 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/internal/cleanup")
                .header(header::AUTHORIZATION, "Bearer wrong-token")
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_401.status(), StatusCode::UNAUTHORIZED);

    // Valid bearer token -> 200 and exact deletion counts
    let res_ok = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/internal/cleanup")
                .header(
                    header::AUTHORIZATION,
                    "Bearer cleanup-secret-token-at-least-32b",
                )
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("res");
    assert_eq!(res_ok.status(), StatusCode::OK);
    let report: Value =
        serde_json::from_slice(&res_ok.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(report["deleted_guest_ip_buckets"], 1);
    assert_eq!(report["deleted_auth_challenges"], 2);
    assert_eq!(report["deleted_refresh_tokens"], 2);

    let mut remaining_ip = conn
        .query("SELECT ip_hash FROM guest_ip_buckets;", ())
        .await
        .expect("q");
    assert_eq!(
        remaining_ip
            .next()
            .await
            .expect("n")
            .expect("row")
            .get::<String>(0)
            .expect("s"),
        "ip_today"
    );
    assert!(remaining_ip.next().await.expect("n").is_none());

    let mut remaining_ch = conn
        .query("SELECT id FROM auth_challenges;", ())
        .await
        .expect("q");
    assert_eq!(
        remaining_ch
            .next()
            .await
            .expect("n")
            .expect("row")
            .get::<String>(0)
            .expect("s"),
        "ch_active"
    );
    assert!(remaining_ch.next().await.expect("n").is_none());

    let mut remaining_rt = conn
        .query("SELECT id FROM refresh_tokens ORDER BY id;", ())
        .await
        .expect("q");
    let rt1: String = remaining_rt
        .next()
        .await
        .expect("n")
        .expect("r1")
        .get(0)
        .expect("s");
    let rt2: String = remaining_rt
        .next()
        .await
        .expect("n")
        .expect("r2")
        .get(0)
        .expect("s");
    assert_eq!(
        [rt1.as_str(), rt2.as_str()],
        ["rt_active", "rt_revoked_recent"]
    );
    assert!(remaining_rt.next().await.expect("n").is_none());
}

// ----------------------------------------------------------------------------
// 5. Zero-retention JSON logging check across billing & cleanup
// ----------------------------------------------------------------------------
#[tokio::test]
async fn billing_and_cleanup_zero_retention_logging() {
    let now = 1_795_521_600;
    let mock_stripe = MockStripeServer::start(json!({
        "id": "sub_log_test_999",
        "customer": "cus_log_test_999",
        "status": "active",
        "current_period_end": now + 86_400,
        "metadata": { "user_id": "u_log" }
    }))
    .await;
    let mock_gemini = MockGeminiServer::start().await;
    let (state, pool, _, cfg) = setup_env(&mock_stripe.base_url, &mock_gemini.base_url, now).await;
    seed_user(&pool, "u_log", "free").await;
    let jwt = issue_jwt("u_log", &cfg, now);
    let app = build_router(state);

    let log_buf = SharedLogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_max_level(tracing::Level::INFO)
        .with_writer(log_buf.clone())
        .finish();

    let evt_payload = json!({
        "id": "evt_log_1",
        "type": "checkout.session.completed",
        "data": {
            "object": {
                "mode": "subscription",
                "client_reference_id": "u_log",
                "customer": "cus_log_test_999",
                "subscription": "sub_log_test_999"
            }
        }
    })
    .to_string();
    let sig_hdr =
        sign_stripe_webhook_payload("whsec_mock_webhook_secret", now, evt_payload.as_bytes());

    async {
        let _ = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/billing/checkout")
                    .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "plan_interval": "monthly",
                            "success_url": "http://localhost:5173/musubi?billing=success",
                            "cancel_url": "http://localhost:5173/musubi?billing=canceled"
                        })
                        .to_string(),
                    ))
                    .expect("req"),
            )
            .await
            .expect("res");

        let _ = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/webhooks/stripe")
                    .header("stripe-signature", sig_hdr.clone())
                    .body(Body::from(evt_payload))
                    .expect("req"),
            )
            .await
            .expect("res");

        let _ = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/internal/cleanup")
                    .header(
                        header::AUTHORIZATION,
                        "Bearer cleanup-secret-token-at-least-32b",
                    )
                    .body(Body::empty())
                    .expect("req"),
            )
            .await
            .expect("res");
    }
    .with_subscriber(subscriber)
    .await;

    let captured = String::from_utf8(log_buf.0.lock().expect("lock").clone()).expect("utf8");
    assert!(!captured.is_empty());
    assert!(!captured.contains("sk_test_mock_secret"));
    assert!(!captured.contains("whsec_mock_webhook_secret"));
    assert!(!captured.contains("cleanup-secret-token-at-least-32b"));
    assert!(!captured.contains("cus_log_test_999"));
    assert!(!captured.contains("sub_log_test_999"));
    assert!(!captured.contains(&sig_hdr));
    assert!(!captured.contains(&jwt));
}
