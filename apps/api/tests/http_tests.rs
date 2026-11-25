use std::{
    io,
    sync::{Arc, Mutex, Once},
};

use axum::{
    body::Body,
    http::{Method, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::Value;
use tobari_api::{
    build_router, config::AppConfig, db::DbPool, migrations::run_migrations, state::AppState,
};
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
        self.0
            .lock()
            .expect("log buffer lock")
            .extend_from_slice(buf);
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

async fn test_app() -> axum::Router {
    ensure_global_test_tracing();
    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");
    let config = Arc::new(AppConfig::for_test());
    build_router(AppState::new(pool, config))
}

#[tokio::test]
async fn healthz_returns_ok_json_and_request_id() {
    let app = test_app().await;

    let response = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/healthz")
                .body(Body::empty())
                .expect("request"),
        )
        .await
        .expect("response");

    assert_eq!(response.status(), StatusCode::OK);

    let request_id = response
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .expect("x-request-id header");
    assert!(request_id.starts_with("req_"));

    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body bytes")
        .to_bytes();
    let payload: Value = serde_json::from_slice(&bytes).expect("json");
    assert_eq!(payload, serde_json::json!({"status": "ok", "db": "ok"}));
}

#[tokio::test]
async fn cors_allows_pwa_and_capacitor_origins_and_rejects_unknown() {
    let app = test_app().await;

    for allowed_origin in [
        "http://localhost:5173",
        "capacitor://localhost",
        "https://localhost",
    ] {
        let get_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/healthz")
                    .header(header::ORIGIN, allowed_origin)
                    .body(Body::empty())
                    .expect("get request"),
            )
            .await
            .expect("get response");

        assert_eq!(get_res.status(), StatusCode::OK);
        assert_eq!(
            get_res
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some(allowed_origin),
            "expected GET CORS header for {allowed_origin}"
        );

        let preflight_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::OPTIONS)
                    .uri("/healthz")
                    .header(header::ORIGIN, allowed_origin)
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "authorization,x-tobari-device-id",
                    )
                    .body(Body::empty())
                    .expect("options request"),
            )
            .await
            .expect("options response");

        assert!(preflight_res.status().is_success());
        assert_eq!(
            preflight_res
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some(allowed_origin),
            "expected OPTIONS CORS header for {allowed_origin}"
        );
    }

    let unknown_res = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/healthz")
                .header(header::ORIGIN, "https://evil.example")
                .body(Body::empty())
                .expect("unknown origin request"),
        )
        .await
        .expect("unknown origin response");

    assert_eq!(unknown_res.status(), StatusCode::OK);
    assert!(
        unknown_res
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .is_none()
    );
}

#[tokio::test]
async fn zero_retention_json_logging_never_leaks_secrets_slug_email_or_body() {
    let app = test_app().await;
    let buffer = SharedLogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_max_level(tracing::Level::INFO)
        .with_writer(buffer.clone())
        .finish();

    let run = async move {
        let res1 = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/healthz?email=secret.user@example.com")
                    .header(header::AUTHORIZATION, "Bearer super-secret-jwt-token")
                    .body(Body::empty())
                    .expect("req1"),
            )
            .await
            .expect("res1");
        assert_eq!(res1.status(), StatusCode::OK);

        let res2 = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/v1/status/public/secretShareSlugValue1234567890")
                    .header(header::AUTHORIZATION, "Bearer another-secret-token")
                    .body(Body::empty())
                    .expect("req2"),
            )
            .await
            .expect("res2");
        assert_eq!(res2.status(), StatusCode::NOT_FOUND);

        let res3 = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/unknown/secretShareSlugValue1234567890")
                    .header(header::AUTHORIZATION, "Bearer another-secret-token")
                    .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                    .body(Body::from("絶対に漏らしてはいけないメッセージ本文"))
                    .expect("req3"),
            )
            .await
            .expect("res3");
        assert_eq!(res3.status(), StatusCode::NOT_FOUND);
    };

    run.with_subscriber(subscriber).await;

    let raw_logs = {
        let guard = buffer.0.lock().expect("lock buffer");
        String::from_utf8(guard.clone()).expect("utf8 logs")
    };

    assert!(!raw_logs.contains("super-secret-jwt-token"));
    assert!(!raw_logs.contains("another-secret-token"));
    assert!(!raw_logs.contains("secret.user@example.com"));
    assert!(!raw_logs.contains("secretShareSlugValue1234567890"));
    assert!(!raw_logs.contains("絶対に漏らしてはいけないメッセージ本文"));

    let entries: Vec<Value> = raw_logs
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| serde_json::from_str::<Value>(line).expect("valid json log line"))
        .collect();

    assert!(entries.len() >= 2, "expected at least 2 JSON log lines");

    let health_entry = entries
        .iter()
        .find(|v| v.get("route").and_then(Value::as_str) == Some("/healthz"))
        .expect("log entry for /healthz");
    assert_eq!(
        health_entry.get("method").and_then(Value::as_str),
        Some("GET")
    );
    assert_eq!(
        health_entry.get("http_status").and_then(Value::as_u64),
        Some(200)
    );
    assert!(
        health_entry
            .get("request_id")
            .and_then(Value::as_str)
            .is_some()
    );
    assert!(
        health_entry
            .get("latency_ms")
            .and_then(Value::as_u64)
            .is_some()
    );

    let public_status_entry = entries
        .iter()
        .find(|v| v.get("route").and_then(Value::as_str) == Some("/v1/status/public/{share_slug}"))
        .expect("log entry for /v1/status/public/{share_slug}");
    assert_eq!(
        public_status_entry
            .get("http_status")
            .and_then(Value::as_u64),
        Some(404)
    );

    let unmatched_entry = entries
        .iter()
        .find(|v| v.get("route").and_then(Value::as_str) == Some("<unmatched>"))
        .expect("log entry for <unmatched>");
    assert_eq!(
        unmatched_entry.get("method").and_then(Value::as_str),
        Some("POST")
    );
    assert_eq!(
        unmatched_entry.get("http_status").and_then(Value::as_u64),
        Some(404)
    );
}
