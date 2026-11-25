use std::{
    fs,
    io::{self, Cursor},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Once},
};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path as AxumPath, State},
    http::{HeaderMap, Method, Request, StatusCode, header},
    routing::get,
};
use bytes::Bytes;
use http_body_util::BodyExt;
use image::{
    ExtendedColorType, ImageBuffer, ImageFormat, Rgb, RgbImage, Rgba, codecs::jpeg::JpegEncoder,
};
use serde_json::{Value, json};
use tobari_api::{
    auth::encode_access_token,
    billing::sign_stripe_webhook_payload,
    build_router,
    clock::{Clock, SystemClock},
    config::{AppConfig, AppEnv, ConfigError},
    db::DbPool,
    image_prep::prepare_image,
    llm::gemini::verify_gemini_models_startup,
    migrations::run_migrations,
    state::AppState,
};
use tokio::{net::TcpListener, task::JoinHandle};
use tower::ServiceExt;
use tracing::instrument::WithSubscriber;
use tracing_subscriber::fmt::MakeWriter;
use uuid::Uuid;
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

struct ScratchDirGuard(PathBuf);

impl ScratchDirGuard {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("tobari_audit_{}", Uuid::now_v7().simple()));
        fs::create_dir_all(&dir).expect("create isolated scratch dir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for ScratchDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Clone)]
struct MockGeminiAuditState {
    expected_api_key: String,
    secret_reply_text: String,
    model_status: StatusCode,
}

struct MockAuditServer {
    base_url: String,
    _handle: JoinHandle<()>,
}

impl MockAuditServer {
    async fn start(
        expected_api_key: &str,
        secret_reply_text: &str,
        model_status: StatusCode,
    ) -> Self {
        let state = MockGeminiAuditState {
            expected_api_key: expected_api_key.to_owned(),
            secret_reply_text: secret_reply_text.to_owned(),
            model_status,
        };

        let app = Router::new()
            .route(
                "/v1beta/models/{model_id}",
                get(handle_model_probe).post(handle_generate),
            )
            .with_state(state);

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock server");
        let addr = listener.local_addr().expect("mock local addr");
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        Self {
            base_url: format!("http://{addr}"),
            _handle: handle,
        }
    }
}

async fn handle_model_probe(
    State(state): State<MockGeminiAuditState>,
    headers: HeaderMap,
    AxumPath(model_id): AxumPath<String>,
) -> StatusCode {
    let key = headers
        .get("x-goog-api-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if key != state.expected_api_key {
        return StatusCode::UNAUTHORIZED;
    }
    if model_id == "gemini-3.5-flash-lite" || model_id == "gemini-4-hydrogen" {
        state.model_status
    } else {
        StatusCode::NOT_FOUND
    }
}

async fn handle_generate(
    State(state): State<MockGeminiAuditState>,
    AxumPath(model_action): AxumPath<String>,
    body: Bytes,
) -> (StatusCode, Json<Value>) {
    let req_str = String::from_utf8_lossy(&body);
    let inner_json = if req_str.contains("推敲結果") || req_str.contains("調整指示") {
        json!({
            "text": state.secret_reply_text,
            "note": "微調整済み"
        })
    } else if model_action.starts_with("gemini-3.5-flash-lite") {
        json!({
            "urgency": "low",
            "detected_relationship": "boss",
            "summary": format!("要約: {}", state.secret_reply_text),
            "empathy_message": "無理せず一息ついてくださいね。",
            "replies": {
                "polite": { "text": state.secret_reply_text, "note": "丁寧" },
                "soft": { "text": "承知しました。少し確認いたします。", "note": "やわらかめ" },
                "hold": { "text": "確認後にお返事いたします。", "note": "保留" }
            }
        })
    } else {
        json!({
            "replies": {
                "polite": { "text": state.secret_reply_text, "note": "丁寧" },
                "soft": { "text": "落ち着いて対応しましょう。", "note": "やわらかめ" },
                "hold": { "text": "明日確認のうえご連絡いたします。", "note": "保留" }
            }
        })
    };

    let payload = json!({
        "candidates": [{
            "content": {
                "parts": [{
                    "text": inner_json.to_string()
                }]
            },
            "finishReason": "STOP"
        }],
        "usageMetadata": {
            "promptTokenCount": 100,
            "candidatesTokenCount": 80
        }
    });
    (StatusCode::OK, Json(payload))
}

fn build_multipart_filter_body(boundary: &str, jpeg_bytes: &[u8], body_text: &str) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"image\"; filename=\"screenshot.jpg\"\r\n",
    );
    body.extend_from_slice(b"Content-Type: image/jpeg\r\n\r\n");
    body.extend_from_slice(jpeg_bytes);
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"text\"\r\n\r\n");
    body.extend_from_slice(body_text.as_bytes());
    body.extend_from_slice(b"\r\n");

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        b"Content-Disposition: form-data; name=\"relationship\"\r\n\r\nauto\r\n",
    );

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"stance\"\r\n\r\nnormal\r\n");
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

fn collect_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("read src dir") {
        let entry = entry.expect("dir entry");
        let path = entry.path();
        if path.is_dir() {
            collect_rs_files(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

#[tokio::test]
async fn zero_tmp_writes_during_image_pipeline() {
    let scratch = ScratchDirGuard::new();

    // 1. Static source audit: backend src/ must never touch filesystem or /tmp APIs.
    let src_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut rs_files = Vec::new();
    collect_rs_files(&src_root, &mut rs_files);
    assert!(!rs_files.is_empty());

    let forbidden_apis = [
        "std::fs",
        "tokio::fs",
        "tempfile",
        "NamedTempFile",
        "OpenOptions",
    ];
    for file in rs_files {
        let content = fs::read_to_string(&file).expect("read rs source");
        for line in content.lines() {
            let trimmed = line.trim_start();
            if trimmed.starts_with("//") {
                continue;
            }
            for pattern in forbidden_apis {
                assert!(
                    !line.contains(pattern),
                    "forbidden filesystem API '{pattern}' found in {}",
                    file.display()
                );
            }
        }
    }

    // 2. Runtime memory-only processing across PNG, EXIF-tainted JPEG, and WebP.
    let png_img = ImageBuffer::from_fn(1920, 1280, |x, _y| Rgba([x as u8, 90, 160, 200]));
    let mut png_bytes = Vec::new();
    image::DynamicImage::ImageRgba8(png_img)
        .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .expect("encode png");
    let png_prepared = prepare_image(Bytes::from(png_bytes), Some("image/png"))
        .await
        .expect("prepare png");
    assert_eq!(png_prepared.width, 1280);

    let rgb_img = RgbImage::from_pixel(800, 600, Rgb([45, 70, 95]));
    let mut base_jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut base_jpeg, 85)
        .encode(rgb_img.as_raw(), 800, 600, ExtendedColorType::Rgb8)
        .expect("encode jpeg");
    let mut exif_jpeg = Vec::new();
    exif_jpeg.extend_from_slice(&base_jpeg[..2]);
    let exif_payload = b"Exif\0\0SECRET_GPS_LAT_35_6812";
    let seg_len = (exif_payload.len() + 2) as u16;
    exif_jpeg.extend_from_slice(&[0xFF, 0xE1]);
    exif_jpeg.extend_from_slice(&seg_len.to_be_bytes());
    exif_jpeg.extend_from_slice(exif_payload);
    exif_jpeg.extend_from_slice(&base_jpeg[2..]);

    let jpeg_prepared = prepare_image(Bytes::from(exif_jpeg), Some("image/jpeg"))
        .await
        .expect("prepare jpeg");
    assert!(
        !jpeg_prepared
            .jpeg_bytes
            .windows(2)
            .any(|w| w == [0xFF, 0xE1])
    );
    assert!(
        !jpeg_prepared
            .jpeg_bytes
            .windows(b"SECRET_GPS_LAT_35_6812".len())
            .any(|w| w == b"SECRET_GPS_LAT_35_6812")
    );

    let mut webp_bytes = Vec::new();
    image::DynamicImage::ImageRgb8(rgb_img)
        .write_to(&mut Cursor::new(&mut webp_bytes), ImageFormat::WebP)
        .expect("encode webp");
    let webp_prepared = prepare_image(Bytes::from(webp_bytes), Some("image/webp"))
        .await
        .expect("prepare webp");
    assert_eq!(webp_prepared.width, 800);

    let remaining: Vec<_> = fs::read_dir(scratch.path())
        .expect("read scratch dir")
        .collect();
    assert!(remaining.is_empty(), "scratch dir must remain empty");
}

#[tokio::test]
async fn zero_payload_logging_across_all_sensitive_endpoints() {
    ensure_global_test_tracing();

    let gemini_key = "audit-gemini-paid-key-secret-xyz";
    let secret_body_text = "絶対にログへ残してはいけない相談本文_AUDIT_SECRET";
    let secret_reply_text = "AIが生成した秘密の返信案_REPLY_SECRET";
    let secret_email = "audit-private-user@example.com";
    let secret_slug = "auditSecretShareSlug9876543210";
    let secret_device_id = Uuid::new_v4().to_string();
    let cleanup_token = "audit-cleanup-bearer-token-32chars!!";
    let stripe_webhook_secret = "whsec_audit_stripe_secret_value_123";

    let mock = MockAuditServer::start(gemini_key, secret_reply_text, StatusCode::OK).await;

    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");

    let mut config = AppConfig::for_test();
    config.gemini_api_base_url = mock.base_url.clone();
    config.gemini_api_key = Some(Zeroizing::new(gemini_key.to_owned()));
    config.cleanup_bearer_token = Some(Zeroizing::new(cleanup_token.to_owned()));
    config.stripe_webhook_secret = Some(Zeroizing::new(stripe_webhook_secret.to_owned()));
    let config = Arc::new(config);

    let conn = pool.connect().await.expect("db connect");
    conn.execute(
        "INSERT INTO users (id, auth_provider, provider_subject, plan_tier, trial_hydrogen_remaining, trial_refine_remaining)
         VALUES ('usr_audit_1', 'email', 'audit_subj_1', 'plus', 3, 3)",
        (),
    )
    .await
    .expect("insert user");
    drop(conn);

    let now_unix_secs = SystemClock.now_unix_secs();
    let jwt = encode_access_token("usr_audit_1", &config.jwt_secret, now_unix_secs, 900)
        .expect("encode jwt");
    let app = build_router(AppState::new(pool, Arc::clone(&config)));

    let buffer = SharedLogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_max_level(tracing::Level::INFO)
        .with_writer(buffer.clone())
        .finish();

    let rgb = RgbImage::from_pixel(320, 240, Rgb([12, 24, 36]));
    let mut jpeg_bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg_bytes, 82)
        .encode(rgb.as_raw(), 320, 240, ExtendedColorType::Rgb8)
        .expect("encode jpeg");

    let stripe_payload = json!({
        "id": "evt_audit_zero_retention_1",
        "type": "customer.subscription.deleted",
        "data": {
            "object": {
                "id": "sub_audit_none",
                "customer": "cus_audit_none",
                "status": "canceled",
                "current_period_end": now_unix_secs + 3600
            }
        }
    })
    .to_string();
    let stripe_sig = sign_stripe_webhook_payload(
        stripe_webhook_secret,
        now_unix_secs,
        stripe_payload.as_bytes(),
    );

    let jwt_for_req = jwt.clone();
    let stripe_sig_for_req = stripe_sig.clone();
    let device_id_for_req = secret_device_id.clone();

    let run = async move {
        // 1. POST /v1/tobari/filter (multipart image + sensitive body)
        let boundary = "tobariAuditBoundary99";
        let multipart_body = build_multipart_filter_body(boundary, &jpeg_bytes, secret_body_text);
        let filter_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .header("x-tobari-device-id", device_id_for_req)
                    .body(Body::from(multipart_body))
                    .expect("filter req"),
            )
            .await
            .expect("filter res");
        assert_eq!(filter_res.status(), StatusCode::OK);
        let _ = filter_res.into_body().collect().await.expect("collect sse");

        // 2. POST /v1/tobari/refine (authenticated)
        let refine_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/refine")
                    .header(header::AUTHORIZATION, format!("Bearer {jwt_for_req}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "summary": secret_body_text,
                            "current_reply": secret_reply_text,
                            "relationship": "boss",
                            "adjustment": "shorter"
                        })
                        .to_string(),
                    ))
                    .expect("refine req"),
            )
            .await
            .expect("refine res");
        assert_eq!(refine_res.status(), StatusCode::OK);

        // 3. POST /v1/auth/magic-link
        let magic_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/auth/magic-link")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({ "email": secret_email }).to_string()))
                    .expect("magic req"),
            )
            .await
            .expect("magic res");
        assert_eq!(magic_res.status(), StatusCode::ACCEPTED);

        // 4. GET /v1/status/public/{share_slug}
        let status_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri(format!("/v1/status/public/{secret_slug}"))
                    .body(Body::empty())
                    .expect("status req"),
            )
            .await
            .expect("status res");
        assert_eq!(status_res.status(), StatusCode::NOT_FOUND);

        // 5. POST /v1/webhooks/stripe
        let webhook_res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/webhooks/stripe")
                    .header("stripe-signature", &stripe_sig_for_req)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(stripe_payload))
                    .expect("webhook req"),
            )
            .await
            .expect("webhook res");
        assert_eq!(webhook_res.status(), StatusCode::OK);

        // 6. POST /internal/cleanup
        let cleanup_res = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/internal/cleanup")
                    .header(header::AUTHORIZATION, format!("Bearer {cleanup_token}"))
                    .body(Body::empty())
                    .expect("cleanup req"),
            )
            .await
            .expect("cleanup res");
        assert_eq!(cleanup_res.status(), StatusCode::OK);
    };

    run.with_subscriber(subscriber).await;

    let raw_logs = {
        let guard = buffer.0.lock().expect("lock buffer");
        String::from_utf8(guard.clone()).expect("utf8 logs")
    };
    assert!(!raw_logs.trim().is_empty(), "expected structured logs");

    for line in raw_logs.lines().filter(|l| !l.trim().is_empty()) {
        serde_json::from_str::<Value>(line).expect("every log line must be valid JSON");
    }

    for forbidden in [
        secret_body_text,
        secret_reply_text,
        secret_email,
        secret_slug,
        secret_device_id.as_str(),
        jwt.as_str(),
        gemini_key,
        cleanup_token,
        stripe_webhook_secret,
        stripe_sig.as_str(),
    ] {
        assert!(
            !raw_logs.contains(forbidden),
            "sensitive value leaked into JSON logs: {forbidden}"
        );
    }
}

#[tokio::test]
async fn production_paid_tier_and_startup_model_verification() {
    let lookup_from = |pairs: Vec<(&str, &str)>| {
        let map: std::collections::HashMap<String, String> = pairs
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .collect();
        move |key: &str| map.get(key).cloned()
    };

    for env_name in ["staging", "production"] {
        let unpaid = AppConfig::from_lookup(lookup_from(vec![
            ("APP_ENV", env_name),
            ("GEMINI_PAID_TIER", "false"),
            ("GEMINI_API_KEY", "real-paid-key-123456"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
        ]))
        .expect("parse");
        assert_eq!(
            unpaid.validate_paid_tier_policy(),
            Err(ConfigError::PaidTierRequired)
        );

        let placeholder_key = AppConfig::from_lookup(lookup_from(vec![
            ("APP_ENV", env_name),
            ("GEMINI_PAID_TIER", "true"),
            ("GEMINI_API_KEY", "replace_with_key"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
        ]))
        .expect("parse");
        assert_eq!(
            placeholder_key.validate_paid_tier_policy(),
            Err(ConfigError::WeakSecret {
                key: "GEMINI_API_KEY"
            })
        );

        let weak_cleanup = AppConfig::from_lookup(lookup_from(vec![
            ("APP_ENV", env_name),
            ("GEMINI_PAID_TIER", "true"),
            ("GEMINI_API_KEY", "real-paid-key-123456"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
            ("CLEANUP_BEARER_TOKEN", "short"),
        ]))
        .expect("parse");
        assert_eq!(
            weak_cleanup.validate_paid_tier_policy(),
            Err(ConfigError::WeakSecret {
                key: "CLEANUP_BEARER_TOKEN"
            })
        );
    }

    let ok_server = MockAuditServer::start("paid-tier-probe-key", "ok", StatusCode::OK).await;
    let mut cfg = AppConfig::for_test();
    cfg.app_env = AppEnv::Production;
    cfg.gemini_api_base_url = ok_server.base_url.clone();
    cfg.gemini_api_key = Some(Zeroizing::new("paid-tier-probe-key".to_owned()));
    verify_gemini_models_startup(&cfg)
        .await
        .expect("startup model verification should pass when both models return 200");

    let fail_server =
        MockAuditServer::start("paid-tier-probe-key", "err", StatusCode::FORBIDDEN).await;
    cfg.gemini_api_base_url = fail_server.base_url.clone();
    let err = verify_gemini_models_startup(&cfg)
        .await
        .expect_err("startup model verification should reject HTTP 403");
    assert!(err.contains("403"));
}

#[tokio::test]
async fn security_and_sse_headers_enforced() {
    ensure_global_test_tracing();
    let mock = MockAuditServer::start("header-check-key", "返信案テスト", StatusCode::OK).await;

    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");
    let mut cfg = AppConfig::for_test();
    cfg.gemini_api_base_url = mock.base_url.clone();
    cfg.gemini_api_key = Some(Zeroizing::new("header-check-key".to_owned()));
    let app = build_router(AppState::new(pool, Arc::new(cfg)));

    let health_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/healthz")
                .body(Body::empty())
                .expect("health req"),
        )
        .await
        .expect("health res");
    assert_eq!(health_res.status(), StatusCode::OK);
    assert_eq!(
        health_res
            .headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        health_res
            .headers()
            .get("referrer-policy")
            .and_then(|v| v.to_str().ok()),
        Some("no-referrer")
    );
    assert_eq!(
        health_res
            .headers()
            .get("x-frame-options")
            .and_then(|v| v.to_str().ok()),
        Some("DENY")
    );
    assert_eq!(
        health_res
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-store")
    );

    let boundary = "tobariHeaderBoundary";
    let mut body = Vec::new();
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"text\"\r\n\r\n");
    body.extend_from_slice("明日の打ち合わせの件です。".as_bytes());
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let sse_res = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .header("x-tobari-device-id", Uuid::new_v4().to_string())
                .body(Body::from(body))
                .expect("sse req"),
        )
        .await
        .expect("sse res");
    assert_eq!(sse_res.status(), StatusCode::OK);
    assert_eq!(
        sse_res
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-cache, no-transform")
    );
    assert_eq!(
        sse_res
            .headers()
            .get("x-accel-buffering")
            .and_then(|v| v.to_str().ok()),
        Some("no")
    );
    assert_eq!(
        sse_res
            .headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        sse_res
            .headers()
            .get("x-frame-options")
            .and_then(|v| v.to_str().ok()),
        Some("DENY")
    );
}
