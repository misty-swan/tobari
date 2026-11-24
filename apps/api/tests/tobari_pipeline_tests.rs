use std::{
    collections::VecDeque,
    io::{self, Cursor},
    sync::{
        Arc, Mutex, Once,
        atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, State},
    http::{HeaderMap, Method, Request, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use http_body_util::BodyExt;
use image::{DynamicImage, ImageBuffer, ImageFormat, Rgba};
use libsql::params;
use serde_json::{Value, json};
use tobari_api::{
    auth::encode_access_token,
    build_router,
    clock::Clock,
    config::{AppConfig, AppEnv, DEFAULT_STAGE2_TIMEOUT_MS},
    db::DbPool,
    llm::{
        gemini::verify_gemini_models_startup,
        types::{
            ModelTier, RefineResponse, ReplyStyle, SseDoneEvent, SseErrorEvent,
            SseFilterResultEvent, SseMetaEvent, SseReplyResultEvent, Urgency,
        },
    },
    migrations::run_migrations,
    quota::QuotaResponse,
    state::AppState,
};
use tokio::{net::TcpListener, sync::Notify, task::JoinHandle};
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

#[derive(Clone)]
enum MockModelAction {
    Success { body: Value },
    GatedSuccess { body: Value },
    DelaySuccess { delay: Duration, body: Value },
    HttpStatus { status: StatusCode, body: Value },
}

#[derive(Clone, Debug)]
struct RecordedGeminiCall {
    model: String,
    api_key: Option<String>,
    thinking_level: Option<String>,
    max_output_tokens: Option<u64>,
    schema_title: Option<String>,
    has_inline_image: bool,
    image_dimensions: Option<(u32, u32)>,
    image_has_exif_app1: bool,
    user_text_combined: String,
}

#[derive(Default)]
struct MockGeminiState {
    flash_queue: Mutex<VecDeque<MockModelAction>>,
    hydrogen_queue: Mutex<VecDeque<MockModelAction>>,
    recorded_calls: Mutex<Vec<RecordedGeminiCall>>,
    hydrogen_started_count: AtomicUsize,
    hydrogen_started: Notify,
    hydrogen_released: AtomicBool,
    hydrogen_release: Notify,
    hydrogen_aborted_count: AtomicUsize,
    hydrogen_aborted_notify: Notify,
    model_probe_status: Mutex<StatusCode>,
}

impl MockGeminiState {
    fn push_flash(&self, action: MockModelAction) {
        self.flash_queue
            .lock()
            .expect("flash queue")
            .push_back(action);
    }

    fn push_hydrogen(&self, action: MockModelAction) {
        self.hydrogen_queue
            .lock()
            .expect("hydrogen queue")
            .push_back(action);
    }

    fn calls(&self) -> Vec<RecordedGeminiCall> {
        self.recorded_calls.lock().expect("recorded calls").clone()
    }

    async fn wait_hydrogen_started(&self) {
        loop {
            let notified = self.hydrogen_started.notified();
            if self.hydrogen_started_count.load(Ordering::SeqCst) > 0 {
                return;
            }
            notified.await;
        }
    }

    fn release_hydrogen(&self) {
        self.hydrogen_released.store(true, Ordering::SeqCst);
        self.hydrogen_release.notify_waiters();
    }

    async fn wait_hydrogen_released(&self) {
        loop {
            let notified = self.hydrogen_release.notified();
            if self.hydrogen_released.load(Ordering::SeqCst) {
                return;
            }
            notified.await;
        }
    }
}

struct ActiveRequestGuard {
    completed: bool,
    state: Arc<MockGeminiState>,
}

impl Drop for ActiveRequestGuard {
    fn drop(&mut self) {
        if !self.completed {
            self.state
                .hydrogen_aborted_count
                .fetch_add(1, Ordering::SeqCst);
            self.state.hydrogen_aborted_notify.notify_waiters();
        }
    }
}

struct MockGeminiServer {
    base_url: String,
    state: Arc<MockGeminiState>,
    handle: JoinHandle<()>,
}

impl Drop for MockGeminiServer {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

impl MockGeminiServer {
    async fn start() -> Self {
        let state = Arc::new(MockGeminiState {
            model_probe_status: Mutex::new(StatusCode::OK),
            ..Default::default()
        });
        let router = Router::new()
            .route(
                "/v1beta/models/{model_or_action}",
                get(mock_model_probe).post(mock_generate_content),
            )
            .with_state(Arc::clone(&state));

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock gemini");
        let addr = listener.local_addr().expect("mock addr");
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        Self {
            base_url: format!("http://{addr}"),
            state,
            handle,
        }
    }
}

async fn mock_model_probe(
    Path(model): Path<String>,
    State(state): State<Arc<MockGeminiState>>,
) -> impl IntoResponse {
    let status = *state.model_probe_status.lock().expect("probe status");
    (status, Json(json!({ "name": format!("models/{model}") })))
}

async fn mock_generate_content(
    Path(model_and_action): Path<String>,
    State(state): State<Arc<MockGeminiState>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> impl IntoResponse {
    let model = model_and_action
        .strip_suffix(":generateContent")
        .unwrap_or(&model_and_action)
        .to_owned();

    let api_key = headers
        .get("x-goog-api-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);

    let gen_cfg = payload.get("generationConfig");
    let thinking_level = gen_cfg
        .and_then(|g| g.get("thinkingConfig"))
        .and_then(|t| t.get("thinkingLevel"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let max_output_tokens = gen_cfg
        .and_then(|g| g.get("maxOutputTokens"))
        .and_then(Value::as_u64);
    let schema_title = gen_cfg
        .and_then(|g| g.get("responseJsonSchema"))
        .and_then(|s| s.get("title"))
        .and_then(Value::as_str)
        .map(str::to_owned);

    let mut has_inline_image = false;
    let mut image_dimensions = None;
    let mut image_has_exif_app1 = false;
    let mut user_text_parts = Vec::new();

    if let Some(parts) = payload
        .get("contents")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
    {
        for part in parts {
            if let Some(text) = part.get("text").and_then(Value::as_str) {
                user_text_parts.push(text.to_owned());
            }
            if let Some(inline) = part.get("inlineData") {
                has_inline_image = true;
                if let Some(b64) = inline.get("data").and_then(Value::as_str)
                    && let Ok(bytes) = STANDARD.decode(b64)
                {
                    image_has_exif_app1 = bytes.windows(2).any(|w| w == [0xFF, 0xE1]);
                    if let Ok(img) = image::load_from_memory(&bytes) {
                        image_dimensions = Some((img.width(), img.height()));
                    }
                }
            }
        }
    }

    state
        .recorded_calls
        .lock()
        .expect("calls lock")
        .push(RecordedGeminiCall {
            model: model.clone(),
            api_key,
            thinking_level,
            max_output_tokens,
            schema_title: schema_title.clone(),
            has_inline_image,
            image_dimensions,
            image_has_exif_app1,
            user_text_combined: user_text_parts.join("\n"),
        });

    let is_hydrogen = model.contains("hydrogen");
    let action = if is_hydrogen {
        state
            .hydrogen_queue
            .lock()
            .expect("hydrogen queue")
            .pop_front()
    } else {
        state.flash_queue.lock().expect("flash queue").pop_front()
    };

    let action = action.unwrap_or_else(|| MockModelAction::Success {
        body: default_gemini_response_for_schema(schema_title.as_deref(), is_hydrogen),
    });

    let mut guard = is_hydrogen.then(|| ActiveRequestGuard {
        completed: false,
        state: Arc::clone(&state),
    });

    if is_hydrogen {
        state.hydrogen_started_count.fetch_add(1, Ordering::SeqCst);
        state.hydrogen_started.notify_waiters();
    }

    let response = match action {
        MockModelAction::Success { body } => (StatusCode::OK, Json(body)).into_response(),
        MockModelAction::GatedSuccess { body } => {
            state.wait_hydrogen_released().await;
            (StatusCode::OK, Json(body)).into_response()
        }
        MockModelAction::DelaySuccess { delay, body } => {
            tokio::time::sleep(delay).await;
            (StatusCode::OK, Json(body)).into_response()
        }
        MockModelAction::HttpStatus { status, body } => (status, Json(body)).into_response(),
    };

    if let Some(g) = guard.as_mut() {
        g.completed = true;
    }

    response
}

fn gemini_json_candidate(inner_json: Value, include_thought: bool) -> Value {
    let mut parts = Vec::new();
    if include_thought {
        parts.push(json!({
            "thought": true,
            "text": "{\"ignore_me\": \"thought output should be skipped\"}"
        }));
    }
    parts.push(json!({
        "text": inner_json.to_string()
    }));

    json!({
        "candidates": [{
            "content": { "parts": parts },
            "finishReason": "STOP"
        }],
        "usageMetadata": {
            "promptTokenCount": 120,
            "candidatesTokenCount": 80,
            "thoughtsTokenCount": if include_thought { 40 } else { 0 }
        }
    })
}

fn default_stage1_inner() -> Value {
    json!({
        "urgency": "medium",
        "summary": "今週金曜までに次回の打ち合わせ候補日を共有してほしいという連絡です。",
        "detected_relationship": "colleague",
        "comfort_note": "今日中の返信で問題ありません。一息ついてからで大丈夫です。"
    })
}

fn default_replies_inner() -> Value {
    json!({
        "replies": {
            "polite": {
                "text": "ご連絡ありがとうございます。予定を確認のうえ、本日中にお返事いたします。",
                "note": "期限を先に伝え安心感を与えます"
            },
            "soft": {
                "text": "連絡ありがとう！スケジュール確認してから、今日中に返事するね。",
                "note": "温度感を保ちつつ即答を避けます"
            },
            "hold": {
                "text": "メッセージ確認しました。落ち着いて予定を見たあと、改めてご連絡しますね。",
                "note": "既読スルーを防ぎ余白を確保します"
            }
        }
    })
}

fn default_combined_inner() -> Value {
    json!({
        "urgency": "low",
        "summary": "来週の食事会の候補日をいくつか教えてほしいという連絡です。",
        "detected_relationship": "friend",
        "comfort_note": "今すぐ答えを出さなくても大丈夫です。",
        "replies": default_replies_inner()["replies"]
    })
}

fn default_refine_inner() -> Value {
    json!({
        "text": "ご連絡ありがとうございます。予定を確認して本日中にお返事します。",
        "note": "より短く簡潔に整えました"
    })
}

fn default_gemini_response_for_schema(schema_title: Option<&str>, include_thought: bool) -> Value {
    let inner = match schema_title {
        Some("TobariFilterStage1Response") => default_stage1_inner(),
        Some("TobariReplyStage2Response") => default_replies_inner(),
        Some("TobariCombinedResponse") => default_combined_inner(),
        Some("TobariRefineResponse") => default_refine_inner(),
        _ => default_combined_inner(),
    };
    gemini_json_candidate(inner, include_thought)
}

async fn setup_test_env(
    mock: &MockGeminiServer,
    unix_secs: i64,
    stage2_timeout_ms: u64,
    burst_limit: usize,
) -> (AppState, DbPool, Arc<MockClock>, Arc<AppConfig>) {
    ensure_global_test_tracing();
    let pool = DbPool::in_memory().await.expect("in-memory db");
    run_migrations(&pool).await.expect("migrate");

    let mut cfg = AppConfig::for_test();
    cfg.gemini_api_base_url = mock.base_url.clone();
    cfg.gemini_api_key = Some(Zeroizing::new("test-paid-gemini-api-key-123".to_owned()));
    cfg.gemini_paid_tier = true;
    cfg.stage2_timeout_ms = stage2_timeout_ms;
    cfg.burst_limit_per_minute = burst_limit;
    let config = Arc::new(cfg);
    let clock = Arc::new(MockClock::new(unix_secs));
    let state = AppState::with_clock(pool.clone(), Arc::clone(&config), clock.clone());
    (state, pool, clock, config)
}

async fn seed_user(
    pool: &DbPool,
    id: &str,
    plan_tier: &str,
    trial_hydrogen: i64,
    trial_refine: i64,
) {
    let conn = pool.connect().await.expect("connect");
    conn.execute(
        "INSERT INTO users (id, auth_provider, provider_subject, plan_tier, trial_hydrogen_remaining, trial_refine_remaining)
         VALUES (?1, 'email', ?2, ?3, ?4, ?5);",
        params![id, format!("subj_{id}"), plan_tier, trial_hydrogen, trial_refine],
    )
    .await
    .expect("seed user");
}

fn issue_jwt(user_id: &str, config: &AppConfig, now_unix_secs: i64) -> String {
    encode_access_token(user_id, &config.jwt_secret, now_unix_secs, 86_400 * 7).expect("encode jwt")
}

fn build_multipart_body(
    boundary: &str,
    text: Option<&str>,
    image: Option<(&str, &str, &[u8])>,
    relationship: Option<&str>,
    stance: Option<&str>,
) -> Vec<u8> {
    let mut body = Vec::new();

    let mut push_text_field = |name: &str, val: &str| {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
        );
        body.extend_from_slice(val.as_bytes());
        body.extend_from_slice(b"\r\n");
    };

    if let Some(t) = text {
        push_text_field("text", t);
    }
    if let Some(r) = relationship {
        push_text_field("relationship", r);
    }
    if let Some(s) = stance {
        push_text_field("stance", s);
    }
    if let Some((filename, content_type, bytes)) = image {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!(
                "Content-Disposition: form-data; name=\"image\"; filename=\"{filename}\"\r\n\
                 Content-Type: {content_type}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    }

    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

#[derive(Debug, Clone)]
struct ParsedSseEvent {
    event: String,
    data: Value,
}

fn parse_sse_frames(raw: &str) -> Vec<ParsedSseEvent> {
    let normalized = raw.replace("\r\n", "\n");
    let mut events = Vec::new();
    for block in normalized.split("\n\n") {
        let trimmed = block.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut event_name: Option<String> = None;
        let mut data_lines = Vec::new();
        for line in trimmed.lines() {
            if line.starts_with(':') {
                continue;
            }
            if let Some(rest) = line.strip_prefix("event:") {
                event_name = Some(rest.trim().to_owned());
            } else if let Some(rest) = line.strip_prefix("data:") {
                data_lines.push(rest.trim_start());
            }
        }
        if let Some(event) = event_name {
            let joined = data_lines.join("\n");
            let data: Value = serde_json::from_str(&joined).expect("valid SSE json payload");
            events.push(ParsedSseEvent { event, data });
        }
    }
    events
}

async fn read_next_sse_event(
    resp: &mut reqwest::Response,
    buf: &mut String,
) -> Option<ParsedSseEvent> {
    loop {
        if let Some(idx) = buf.find("\n\n") {
            let block = buf[..idx].to_owned();
            *buf = buf[idx + 2..].to_owned();
            let parsed = parse_sse_frames(&block);
            if let Some(ev) = parsed.into_iter().next() {
                return Some(ev);
            }
            continue;
        }
        match resp.chunk().await.expect("read sse chunk") {
            Some(chunk) => {
                let s = String::from_utf8_lossy(&chunk).replace("\r\n", "\n");
                buf.push_str(&s);
            }
            None => {
                if !buf.trim().is_empty() {
                    let rem = std::mem::take(buf);
                    return parse_sse_frames(&rem).into_iter().next();
                }
                return None;
            }
        }
    }
}

async fn spawn_api_server(state: AppState) -> (String, JoinHandle<()>) {
    let app = build_router(state);
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind api server");
    let addr = listener.local_addr().expect("api addr");
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), handle)
}

async fn query_i64(pool: &DbPool, sql: &str, p: impl libsql::params::IntoParams) -> i64 {
    let conn = pool.connect().await.expect("connect");
    let mut rows = conn.query(sql, p).await.expect("query");
    match rows.next().await.expect("row step") {
        Some(row) => row.get::<i64>(0).expect("i64"),
        None => 0,
    }
}

// ----------------------------------------------------------------------------
// 1. Two-stage SSE ordering, parallel execution, headers, and deterministic labels
// ----------------------------------------------------------------------------
#[tokio::test]
async fn two_stage_sse_streams_filter_result_before_hydrogen_completes_and_maps_labels() {
    let mock = MockGeminiServer::start().await;
    mock.state.push_hydrogen(MockModelAction::GatedSuccess {
        body: default_gemini_response_for_schema(Some("TobariReplyStage2Response"), true),
    });

    // 2026-11-24T12:00:00Z (21:00 JST)
    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 10).await;
    seed_user(&pool, "u_plus", "plus", 0, 0).await;
    let jwt = issue_jwt("u_plus", &cfg, now);

    let (api_url, api_handle) = spawn_api_server(state).await;

    let boundary = "----tobariTestBoundary1";
    let body = build_multipart_body(
        boundary,
        Some("至急明日までに確認お願いします！"),
        None,
        Some("auto"),
        Some("normal"),
    );

    let client = reqwest::Client::new();
    let mut resp = client
        .post(format!("{api_url}/v1/tobari/filter"))
        .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .expect("send filter request");

    assert_eq!(resp.status(), StatusCode::OK);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .expect("content-type");
    assert!(content_type.starts_with("text/event-stream"));
    assert_eq!(
        resp.headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-cache, no-transform")
    );
    assert_eq!(
        resp.headers()
            .get("x-accel-buffering")
            .and_then(|v| v.to_str().ok()),
        Some("no")
    );

    let mut sse_buf = String::new();
    let ev_meta = read_next_sse_event(&mut resp, &mut sse_buf)
        .await
        .expect("meta event");
    assert_eq!(ev_meta.event, "meta");
    let meta: SseMetaEvent = serde_json::from_value(ev_meta.data).expect("meta dto");
    assert!(meta.request_id.starts_with("req_"));
    assert_eq!(meta.remaining_today, None);
    assert!(!meta.fair_use_active);

    // Stage 1 arrives while Hydrogen is STILL blocked on the gate!
    let ev_filter = tokio::time::timeout(
        Duration::from_secs(2),
        read_next_sse_event(&mut resp, &mut sse_buf),
    )
    .await
    .expect("filter_result must arrive before hydrogen completes")
    .expect("filter_result event");
    assert_eq!(ev_filter.event, "filter_result");
    let filter_dto: SseFilterResultEvent =
        serde_json::from_value(ev_filter.data).expect("filter dto");
    assert_eq!(filter_dto.urgency, Urgency::Medium);
    assert_eq!(filter_dto.urgency_label, "今日中でOK");

    // Verify Hydrogen was ALREADY invoked in parallel, then release it.
    tokio::time::timeout(Duration::from_secs(2), mock.state.wait_hydrogen_started())
        .await
        .expect("hydrogen task should start in parallel with stage 1");
    mock.state.release_hydrogen();

    let ev_reply = read_next_sse_event(&mut resp, &mut sse_buf)
        .await
        .expect("reply_result event");
    assert_eq!(ev_reply.event, "reply_result");
    let reply_dto: SseReplyResultEvent = serde_json::from_value(ev_reply.data).expect("reply dto");
    assert_eq!(reply_dto.model_tier, ModelTier::Hydrogen);
    assert!(!reply_dto.fallback);
    assert_eq!(reply_dto.replies.len(), 3);
    assert_eq!(reply_dto.replies[0].style, ReplyStyle::Polite);
    assert_eq!(reply_dto.replies[0].label, "丁寧");
    assert_eq!(reply_dto.replies[1].style, ReplyStyle::Soft);
    assert_eq!(reply_dto.replies[1].label, "やわらかめ");
    assert_eq!(reply_dto.replies[2].style, ReplyStyle::Hold);
    assert_eq!(reply_dto.replies[2].label, "まずは保留");

    let ev_done = read_next_sse_event(&mut resp, &mut sse_buf)
        .await
        .expect("done event");
    assert_eq!(ev_done.event, "done");
    let done_dto: SseDoneEvent = serde_json::from_value(ev_done.data).expect("done dto");
    assert_eq!(done_dto.status, "ok");
    assert!(done_dto.zero_retention_verified);
    assert!(read_next_sse_event(&mut resp, &mut sse_buf).await.is_none());

    // Inspect recorded Gemini calls
    let calls = mock.state.calls();
    assert_eq!(calls.len(), 2);
    let fl_call = calls
        .iter()
        .find(|c| c.model == "gemini-3.5-flash-lite")
        .expect("flash lite stage1 call");
    assert_eq!(
        fl_call.schema_title.as_deref(),
        Some("TobariFilterStage1Response")
    );
    assert_eq!(fl_call.thinking_level, None);
    let h_call = calls
        .iter()
        .find(|c| c.model == "gemini-4-hydrogen")
        .expect("hydrogen call");
    assert_eq!(
        h_call.schema_title.as_deref(),
        Some("TobariReplyStage2Response")
    );
    assert_eq!(
        h_call.api_key.as_deref(),
        Some("test-paid-gemini-api-key-123")
    );
    assert_eq!(h_call.thinking_level.as_deref(), Some("low"));
    assert_eq!(h_call.max_output_tokens, Some(2560));

    let used = query_i64(
        &pool,
        "SELECT filter_count FROM usage_quotas WHERE subject_key = 'user:u_plus' AND period_type = 'daily';",
        (),
    )
    .await;
    assert_eq!(used, 1);

    api_handle.abort();
}

// ----------------------------------------------------------------------------
// 2. 12s timeout default & fallback: true automatic switch (preserving trial)
// ----------------------------------------------------------------------------
#[tokio::test]
async fn stage2_timeout_triggers_flash_lite_fallback_without_consuming_trial() {
    assert_eq!(DEFAULT_STAGE2_TIMEOUT_MS, 12_000);

    let mock = MockGeminiServer::start().await;
    mock.state.push_hydrogen(MockModelAction::DelaySuccess {
        delay: Duration::from_secs(2),
        body: default_gemini_response_for_schema(Some("TobariReplyStage2Response"), false),
    });

    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 120, 10).await;
    seed_user(&pool, "u_trial", "free", 3, 3).await;
    let jwt = issue_jwt("u_trial", &cfg, now);
    let app = build_router(state);

    let boundary = "----tobariTimeoutBoundary";
    let body = build_multipart_body(
        boundary,
        Some("来週のミーティングの件です"),
        None,
        None,
        None,
    );

    let res = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body))
                .expect("req"),
        )
        .await
        .expect("res");

    assert_eq!(res.status(), StatusCode::OK);
    let raw_bytes = res.into_body().collect().await.expect("collect").to_bytes();
    let events = parse_sse_frames(std::str::from_utf8(&raw_bytes).expect("utf8"));
    let names: Vec<&str> = events.iter().map(|e| e.event.as_str()).collect();
    assert_eq!(names, vec!["meta", "filter_result", "reply_result", "done"]);

    let reply_dto: SseReplyResultEvent =
        serde_json::from_value(events[2].data.clone()).expect("reply dto");
    assert_eq!(reply_dto.model_tier, ModelTier::FlashLite);
    assert!(reply_dto.fallback);
    assert_eq!(reply_dto.replies.len(), 3);

    // Fallback Flash Lite call receives Stage 1 summary context
    let calls = mock.state.calls();
    assert_eq!(calls.len(), 3); // Stage 1 + Hydrogen (timed out) + Flash Lite fallback
    let fb_call = calls.last().expect("fallback call");
    assert_eq!(fb_call.model, "gemini-3.5-flash-lite");
    assert!(fb_call.user_text_combined.contains("第1段階の客観的要約"));

    // Trial hydrogen counter must NOT be decremented when fallback occurred
    let trial_left = query_i64(
        &pool,
        "SELECT trial_hydrogen_remaining FROM users WHERE id = 'u_trial';",
        (),
    )
    .await;
    assert_eq!(trial_left, 3);

    // Daily filter quota still records the successfully delivered filter response
    let daily_count = query_i64(
        &pool,
        "SELECT filter_count FROM usage_quotas WHERE subject_key = 'user:u_trial' AND period_type = 'daily';",
        (),
    )
    .await;
    assert_eq!(daily_count, 1);
}

// ----------------------------------------------------------------------------
// 3. Stage 2 5xx/429 automatic fallback
// ----------------------------------------------------------------------------
#[tokio::test]
async fn stage2_upstream_5xx_and_429_fall_back_to_flash_lite() {
    let mock = MockGeminiServer::start().await;
    mock.state.push_hydrogen(MockModelAction::HttpStatus {
        status: StatusCode::SERVICE_UNAVAILABLE,
        body: json!({ "error": { "message": "temporary outage" } }),
    });
    mock.state.push_hydrogen(MockModelAction::HttpStatus {
        status: StatusCode::TOO_MANY_REQUESTS,
        body: json!({ "error": { "message": "rate limited" } }),
    });

    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 10).await;
    seed_user(&pool, "u_plus_fb", "plus", 0, 0).await;
    let jwt = issue_jwt("u_plus_fb", &cfg, now);
    let app = build_router(state);

    for _ in 0..2 {
        let boundary = "----tobari5xx";
        let body = build_multipart_body(boundary, Some("確認お願いします"), None, None, None);
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(body))
                    .expect("req"),
            )
            .await
            .expect("res");
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = res.into_body().collect().await.expect("bytes").to_bytes();
        let events = parse_sse_frames(std::str::from_utf8(&bytes).expect("utf8"));
        assert_eq!(events.last().expect("done").event, "done");
        let reply_dto: SseReplyResultEvent =
            serde_json::from_value(events[2].data.clone()).expect("reply");
        assert_eq!(reply_dto.model_tier, ModelTier::FlashLite);
        assert!(reply_dto.fallback);
    }
}

// ----------------------------------------------------------------------------
// 4. Client disconnect aborts in-flight Hydrogen task & consumes zero quota
// ----------------------------------------------------------------------------
#[tokio::test]
async fn client_disconnect_aborts_hydrogen_task_and_consumes_zero_quota() {
    let mock = MockGeminiServer::start().await;
    mock.state.push_hydrogen(MockModelAction::DelaySuccess {
        delay: Duration::from_secs(15),
        body: default_gemini_response_for_schema(Some("TobariReplyStage2Response"), false),
    });

    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 10).await;
    seed_user(&pool, "u_disc", "free", 3, 3).await;
    let jwt = issue_jwt("u_disc", &cfg, now);
    let (api_url, api_handle) = spawn_api_server(state).await;

    let boundary = "----tobariDisconnect";
    let body = build_multipart_body(boundary, Some("切断テスト本文"), None, None, None);
    let client = reqwest::Client::new();
    let mut resp = client
        .post(format!("{api_url}/v1/tobari/filter"))
        .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .expect("send");

    let mut buf = String::new();
    let ev1 = read_next_sse_event(&mut resp, &mut buf)
        .await
        .expect("meta");
    let ev2 = read_next_sse_event(&mut resp, &mut buf)
        .await
        .expect("filter_result");
    assert_eq!(ev1.event, "meta");
    assert_eq!(ev2.event, "filter_result");

    tokio::time::timeout(Duration::from_secs(2), mock.state.wait_hydrogen_started())
        .await
        .expect("hydrogen started");

    // Simulate client navigating away / aborting Fetch
    drop(resp);

    // Wait briefly for Hyper/Tokio cancellation to drop the mock Hydrogen handler
    let wait_abort = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            let notified = mock.state.hydrogen_aborted_notify.notified();
            if mock.state.hydrogen_aborted_count.load(Ordering::SeqCst) > 0 {
                break;
            }
            notified.await;
        }
    })
    .await;
    assert!(
        wait_abort.is_ok(),
        "expected upstream hydrogen HTTP request to abort on client disconnect"
    );

    // Give spawned task a tick to finish cleanup, then verify zero quota consumption
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(
        query_i64(
            &pool,
            "SELECT COALESCE(SUM(filter_count), 0) FROM usage_quotas WHERE subject_key = 'user:u_disc';",
            (),
        )
        .await,
        0
    );
    assert_eq!(
        query_i64(
            &pool,
            "SELECT trial_hydrogen_remaining FROM users WHERE id = 'u_disc';",
            (),
        )
        .await,
        3
    );

    api_handle.abort();
}

// ----------------------------------------------------------------------------
// 5. Pre-stream 429 JSON vs in-stream event:error (no quota consumed) + JST reset
// ----------------------------------------------------------------------------
#[tokio::test]
async fn pre_stream_429_json_vs_in_stream_error_and_jst_midnight_reset() {
    let mock = MockGeminiServer::start().await;
    // 2026-11-24T14:59:00Z == 2026-11-24T23:59:00+09:00 (1 minute before JST midnight)
    let before_midnight = 1_795_532_340;
    let (state, pool, clock, _) = setup_test_env(&mock, before_midnight, 12_000, 100).await;
    let app = build_router(state);

    let dev_uuid = "11111111-1111-4111-8111-111111111111";
    let boundary = "----tobariQuota";

    // A. Guest uses 3 daily allowances
    for _ in 0..3 {
        let body = build_multipart_body(boundary, Some("連絡です"), None, None, None);
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header("x-tobari-device-id", dev_uuid)
                    .header("x-forwarded-for", "203.0.113.10")
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(body))
                    .expect("req"),
            )
            .await
            .expect("res");
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = res.into_body().collect().await.expect("bytes").to_bytes();
        let events = parse_sse_frames(std::str::from_utf8(&bytes).expect("utf8"));
        assert_eq!(events.last().expect("done").event, "done");
    }

    // Check GET /v1/tobari/quota shows 0 remaining
    let quota_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header("x-tobari-device-id", dev_uuid)
                .header("x-forwarded-for", "203.0.113.10")
                .body(Body::empty())
                .expect("quota req"),
        )
        .await
        .expect("quota res");
    assert_eq!(quota_res.status(), StatusCode::OK);
    let q_bytes = quota_res.into_body().collect().await.expect("q").to_bytes();
    let quota: QuotaResponse = serde_json::from_slice(&q_bytes).expect("quota json");
    assert_eq!(quota.daily_limit, Some(3));
    assert_eq!(quota.used_today, 3);
    assert_eq!(quota.remaining_today, Some(0));
    assert_eq!(quota.reset_at, "2026-11-24T15:00:00Z");

    // 4th request returns pre-stream 429 JSON QUOTA_EXCEEDED without calling Gemini
    let calls_before_429 = mock.state.calls().len();
    let body4 = build_multipart_body(boundary, Some("4回目"), None, None, None);
    let res4 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", dev_uuid)
                .header("x-forwarded-for", "203.0.113.10")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body4))
                .expect("req4"),
        )
        .await
        .expect("res4");
    assert_eq!(res4.status(), StatusCode::TOO_MANY_REQUESTS);
    let err4: Value =
        serde_json::from_slice(&res4.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err4["code"], "QUOTA_EXCEEDED");
    assert_eq!(mock.state.calls().len(), calls_before_429);

    // B. Guest anonymized IP daily limit (15/day across multiple UUIDs on 203.0.113.42)
    for uuid_idx in 1..=5 {
        let uid = format!("22222222-2222-4222-8222-22222222220{uuid_idx}");
        for _ in 0..3 {
            let body = build_multipart_body(boundary, Some("共有WiFi"), None, None, None);
            let res = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/v1/tobari/filter")
                        .header("x-tobari-device-id", &uid)
                        .header("x-forwarded-for", "203.0.113.42")
                        .header(
                            header::CONTENT_TYPE,
                            format!("multipart/form-data; boundary={boundary}"),
                        )
                        .body(Body::from(body))
                        .expect("ip req"),
                )
                .await
                .expect("ip res");
            assert_eq!(res.status(), StatusCode::OK);
            let _ = res.into_body().collect().await.expect("consume");
        }
    }

    // 16th attempt from fresh UUID on same IP gets pre-stream 429 QUOTA_EXCEEDED
    let body_16 = build_multipart_body(boundary, Some("16回目"), None, None, None);
    let res_16 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", "33333333-3333-4333-8333-333333333333")
                .header("x-forwarded-for", "203.0.113.42")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body_16))
                .expect("req16"),
        )
        .await
        .expect("res16");
    assert_eq!(res_16.status(), StatusCode::TOO_MANY_REQUESTS);
    let err_16: Value =
        serde_json::from_slice(&res_16.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err_16["code"], "QUOTA_EXCEEDED");

    // Ensure raw IP was NEVER stored in guest_ip_buckets
    assert_eq!(
        query_i64(
            &pool,
            "SELECT COUNT(*) FROM guest_ip_buckets WHERE ip_hash LIKE '%203.0.113%';",
            (),
        )
        .await,
        0
    );

    // C. Advance clock 65s past JST 00:00:00 -> daily device & daily-salted IP bucket reset
    clock.advance(65);
    let body_reset = build_multipart_body(boundary, Some("翌日テスト"), None, None, None);
    let res_reset = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", dev_uuid)
                .header("x-forwarded-for", "203.0.113.42")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body_reset))
                .expect("req reset"),
        )
        .await
        .expect("res reset");
    assert_eq!(res_reset.status(), StatusCode::OK);
    let _ = res_reset.into_body().collect().await.expect("consume");

    // D. In-stream SSE error cases (SAFETY, IMAGE_UNREADABLE, UPSTREAM_UNAVAILABLE) do NOT consume quota
    let fresh_dev = "44444444-4444-4444-8444-444444444444";
    mock.state.push_flash(MockModelAction::Success {
        body: json!({ "promptFeedback": { "blockReason": "SAFETY" } }),
    });
    mock.state.push_flash(MockModelAction::HttpStatus {
        status: StatusCode::BAD_REQUEST,
        body: json!({ "error": { "message": "Unable to process input image" } }),
    });
    mock.state.push_flash(MockModelAction::HttpStatus {
        status: StatusCode::BAD_GATEWAY,
        body: json!({ "error": { "message": "upstream down" } }),
    });

    for expected_code in [
        "CONTENT_BLOCKED",
        "IMAGE_UNREADABLE",
        "UPSTREAM_UNAVAILABLE",
    ] {
        let b = build_multipart_body(boundary, Some("エラー系テスト"), None, None, None);
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header("x-tobari-device-id", fresh_dev)
                    .header("x-forwarded-for", "198.51.100.77")
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(b))
                    .expect("err req"),
            )
            .await
            .expect("err res");
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = res.into_body().collect().await.expect("bytes").to_bytes();
        let events = parse_sse_frames(std::str::from_utf8(&bytes).expect("utf8"));
        assert_eq!(events[0].event, "meta");
        assert_eq!(events.last().expect("error").event, "error");
        let err_dto: SseErrorEvent =
            serde_json::from_value(events.last().unwrap().data.clone()).expect("err dto");
        assert_eq!(err_dto.code, expected_code);
        assert!(!events.iter().any(|e| e.event == "done"));
    }

    // Quota remained completely unconsumed for fresh_dev and its IP
    assert_eq!(
        query_i64(
            &pool,
            "SELECT COALESCE(SUM(filter_count), 0) FROM usage_quotas WHERE subject_key = ?1;",
            [format!("guest:{fresh_dev}")],
        )
        .await,
        0
    );
}

// ----------------------------------------------------------------------------
// 6. Burst sliding-window limiter (10 req / 60s)
// ----------------------------------------------------------------------------
#[tokio::test]
async fn burst_limit_rejects_11th_request_in_60s_and_recovers_after_window() {
    let mock = MockGeminiServer::start().await;
    let now = 1_795_521_600;
    let (state, _, clock, _) = setup_test_env(&mock, now, 12_000, 10).await;
    let app = build_router(state);
    let dev = "55555555-5555-4555-8555-555555555555";

    for _ in 0..10 {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/v1/tobari/quota")
                    .header("x-tobari-device-id", dev)
                    .body(Body::empty())
                    .expect("req"),
            )
            .await
            .expect("res");
        assert_eq!(res.status(), StatusCode::OK);
    }

    let res11 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header("x-tobari-device-id", dev)
                .body(Body::empty())
                .expect("req11"),
        )
        .await
        .expect("res11");
    assert_eq!(res11.status(), StatusCode::TOO_MANY_REQUESTS);
    let err11: Value =
        serde_json::from_slice(&res11.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err11["code"], "RATE_LIMITED");

    clock.advance(61);
    let res_after = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header("x-tobari-device-id", dev)
                .body(Body::empty())
                .expect("req after"),
        )
        .await
        .expect("res after");
    assert_eq!(res_after.status(), StatusCode::OK);
}

// ----------------------------------------------------------------------------
// 7. Combined 1-request mode (guest, free 0-trial, plus fair-use daily/monthly)
// ----------------------------------------------------------------------------
#[tokio::test]
async fn combined_mode_runs_single_flash_lite_call_for_free_and_fair_use_plus() {
    let mock = MockGeminiServer::start().await;
    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 10).await;
    seed_user(&pool, "u_free_0", "free", 0, 0).await;
    seed_user(&pool, "u_plus_fu", "plus", 0, 0).await;

    // Put u_plus_fu at daily fair-use threshold (40 filter + 10 refine = 50)
    let conn = pool.connect().await.expect("conn");
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count)
         VALUES ('user:u_plus_fu', 'daily', '2026-11-24', 40, 10);",
        (),
    )
    .await
    .expect("seed fair use");

    let app = build_router(state);
    let boundary = "----tobariCombined";

    for (auth_hdr, expected_fair_use) in [
        (
            format!("Bearer {}", issue_jwt("u_free_0", &cfg, now)),
            false,
        ),
        (
            format!("Bearer {}", issue_jwt("u_plus_fu", &cfg, now)),
            true,
        ),
    ] {
        let before_calls = mock.state.calls().len();
        let body = build_multipart_body(boundary, Some("統合モードテスト"), None, None, None);
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header(header::AUTHORIZATION, auth_hdr)
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(body))
                    .expect("req"),
            )
            .await
            .expect("res");
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = res.into_body().collect().await.expect("b").to_bytes();
        let events = parse_sse_frames(std::str::from_utf8(&bytes).expect("utf8"));
        assert_eq!(events.len(), 4);

        let meta: SseMetaEvent = serde_json::from_value(events[0].data.clone()).expect("meta");
        assert_eq!(meta.fair_use_active, expected_fair_use);

        let reply: SseReplyResultEvent =
            serde_json::from_value(events[2].data.clone()).expect("reply");
        assert_eq!(reply.model_tier, ModelTier::FlashLite);
        assert!(!reply.fallback);

        let new_calls = &mock.state.calls()[before_calls..];
        assert_eq!(new_calls.len(), 1);
        assert_eq!(new_calls[0].model, "gemini-3.5-flash-lite");
        assert_eq!(
            new_calls[0].schema_title.as_deref(),
            Some("TobariCombinedResponse")
        );
    }
}

// ----------------------------------------------------------------------------
// 8. Image resizing, EXIF stripping, 10MB limit (413), and input validation (400/401)
// ----------------------------------------------------------------------------
#[tokio::test]
async fn image_preprocessing_and_request_validation_enforce_limits() {
    let mock = MockGeminiServer::start().await;
    let now = 1_795_521_600;
    let (state, _, _, _) = setup_test_env(&mock, now, 12_000, 20).await;
    let app = build_router(state);
    let dev = "66666666-6666-4666-8666-666666666666";

    // Build 2400x1600 PNG in memory
    let img = ImageBuffer::from_fn(2400, 1600, |x, _y| {
        if x % 2 == 0 {
            Rgba([30, 60, 90, 255])
        } else {
            Rgba([240, 240, 240, 180])
        }
    });
    let mut png_bytes = Vec::new();
    DynamicImage::ImageRgba8(img)
        .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .expect("png encode");

    let boundary = "----tobariImageTest";
    let body = build_multipart_body(
        boundary,
        None,
        Some(("screenshot.png", "image/png", &png_bytes)),
        Some("boss"),
        Some("hold"),
    );

    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", dev)
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body))
                .expect("img req"),
        )
        .await
        .expect("img res");
    assert_eq!(res.status(), StatusCode::OK);
    let _ = res.into_body().collect().await.expect("consume");

    let calls = mock.state.calls();
    assert_eq!(calls.len(), 1);
    assert!(calls[0].has_inline_image);
    assert_eq!(calls[0].image_dimensions, Some((1280, 853)));
    assert!(!calls[0].image_has_exif_app1);

    // >10 MiB payload returns 413 JSON PAYLOAD_TOO_LARGE
    let oversize = vec![b'A'; 10 * 1024 * 1024 + 512];
    let big_body = build_multipart_body(
        boundary,
        None,
        Some(("huge.png", "image/png", &oversize)),
        None,
        None,
    );
    let res_413 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", dev)
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(big_body))
                .expect("big req"),
        )
        .await
        .expect("big res");
    assert_eq!(res_413.status(), StatusCode::PAYLOAD_TOO_LARGE);
    let err_413: Value =
        serde_json::from_slice(&res_413.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err_413["code"], "PAYLOAD_TOO_LARGE");

    // Invalid auth / device ID / missing input
    let res_401 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .body(Body::empty())
                .expect("401 req"),
        )
        .await
        .expect("401 res");
    assert_eq!(res_401.status(), StatusCode::UNAUTHORIZED);

    let res_bad_dev = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header("x-tobari-device-id", "not-a-uuid")
                .body(Body::empty())
                .expect("bad dev req"),
        )
        .await
        .expect("bad dev res");
    assert_eq!(res_bad_dev.status(), StatusCode::BAD_REQUEST);
    let err_dev: Value = serde_json::from_slice(
        &res_bad_dev
            .into_body()
            .collect()
            .await
            .expect("b")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(err_dev["code"], "INVALID_DEVICE_ID");

    // Invalid Bearer must NOT fall back to guest even if X-Tobari-Device-Id is present
    let res_bad_bearer = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/tobari/quota")
                .header(header::AUTHORIZATION, "Bearer invalid.jwt.token")
                .header("x-tobari-device-id", dev)
                .body(Body::empty())
                .expect("bad bearer req"),
        )
        .await
        .expect("bad bearer res");
    assert_eq!(res_bad_bearer.status(), StatusCode::UNAUTHORIZED);

    // Missing both image and text returns 400 INVALID_INPUT JSON
    let empty_mp = build_multipart_body(boundary, None, None, Some("friend"), None);
    let res_empty = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/filter")
                .header("x-tobari-device-id", dev)
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(empty_mp))
                .expect("empty req"),
        )
        .await
        .expect("empty res");
    assert_eq!(res_empty.status(), StatusCode::BAD_REQUEST);
}

// ----------------------------------------------------------------------------
// 9. POST /v1/tobari/refine auth, plan gating, trial, fallback, fair use, zero-image
// ----------------------------------------------------------------------------
#[tokio::test]
async fn refine_enforces_plan_trial_fallback_fair_use_and_never_sends_images() {
    let mock = MockGeminiServer::start().await;
    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 20).await;
    seed_user(&pool, "u_ref_free_0", "free", 0, 0).await;
    seed_user(&pool, "u_ref_trial", "free", 3, 3).await;
    seed_user(&pool, "u_ref_plus", "plus", 0, 0).await;

    let app = build_router(state);
    let valid_body = json!({
        "summary": "金曜までに返信してほしいという連絡です。",
        "current_reply": "ご連絡ありがとうございます。確認してお返事します。",
        "relationship": "boss",
        "adjustment": "more_polite"
    });

    // Guest -> 401 UNAUTHORIZED
    let res_guest = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header("x-tobari-device-id", "77777777-7777-4777-8777-777777777777")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(valid_body.to_string()))
                .expect("guest refine"),
        )
        .await
        .expect("res");
    assert_eq!(res_guest.status(), StatusCode::UNAUTHORIZED);

    // Free user with 0 trials -> 403 PLAN_REQUIRED
    let jwt_free_0 = issue_jwt("u_ref_free_0", &cfg, now);
    let res_403 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_free_0}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(valid_body.to_string()))
                .expect("403 req"),
        )
        .await
        .expect("403 res");
    assert_eq!(res_403.status(), StatusCode::FORBIDDEN);
    let err_403: Value =
        serde_json::from_slice(&res_403.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err_403["code"], "PLAN_REQUIRED");

    // Free user with trial -> 200 Hydrogen, decrements trial_refine_remaining, zero images
    let jwt_trial = issue_jwt("u_ref_trial", &cfg, now);
    let res_trial = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_trial}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(valid_body.to_string()))
                .expect("trial req"),
        )
        .await
        .expect("trial res");
    assert_eq!(res_trial.status(), StatusCode::OK);
    let dto_trial: RefineResponse =
        serde_json::from_slice(&res_trial.into_body().collect().await.expect("b").to_bytes())
            .expect("refine dto");
    assert_eq!(dto_trial.model_tier, ModelTier::Hydrogen);
    assert!(!dto_trial.fallback);
    assert!(dto_trial.zero_retention_verified);
    assert!(!mock.state.calls().last().expect("call").has_inline_image);
    assert_eq!(
        query_i64(
            &pool,
            "SELECT trial_refine_remaining FROM users WHERE id = 'u_ref_trial';",
            (),
        )
        .await,
        2
    );

    // Plus user: Hydrogen 503 -> falls back to Flash Lite
    mock.state.push_hydrogen(MockModelAction::HttpStatus {
        status: StatusCode::BAD_GATEWAY,
        body: json!({ "error": { "message": "down" } }),
    });
    let jwt_plus = issue_jwt("u_ref_plus", &cfg, now);
    let res_fb = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_plus}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(valid_body.to_string()))
                .expect("fb req"),
        )
        .await
        .expect("fb res");
    assert_eq!(res_fb.status(), StatusCode::OK);
    let dto_fb: RefineResponse =
        serde_json::from_slice(&res_fb.into_body().collect().await.expect("b").to_bytes())
            .expect("fb dto");
    assert_eq!(dto_fb.model_tier, ModelTier::FlashLite);
    assert!(dto_fb.fallback);

    // ContentBlocked on Hydrogen -> 502 without consuming free trial
    mock.state.push_hydrogen(MockModelAction::Success {
        body: json!({ "promptFeedback": { "blockReason": "SAFETY" } }),
    });
    let res_blocked = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_trial}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(valid_body.to_string()))
                .expect("blocked req"),
        )
        .await
        .expect("blocked res");
    assert_eq!(res_blocked.status(), StatusCode::BAD_GATEWAY);
    assert_eq!(
        query_i64(
            &pool,
            "SELECT trial_refine_remaining FROM users WHERE id = 'u_ref_trial';",
            (),
        )
        .await,
        2
    );

    // Malformed / unknown-field JSON -> 400 INVALID_INPUT JSON
    let res_400 = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/tobari/refine")
                .header(header::AUTHORIZATION, format!("Bearer {jwt_plus}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "summary": "s",
                        "current_reply": "r",
                        "adjustment": "shorter",
                        "extra_unknown": true
                    })
                    .to_string(),
                ))
                .expect("400 req"),
        )
        .await
        .expect("400 res");
    assert_eq!(res_400.status(), StatusCode::BAD_REQUEST);
    let err_400: Value =
        serde_json::from_slice(&res_400.into_body().collect().await.expect("b").to_bytes())
            .expect("json");
    assert_eq!(err_400["code"], "INVALID_INPUT");
}

// ----------------------------------------------------------------------------
// 10. Startup Paid Tier policy & Gemini model probe verification
// ----------------------------------------------------------------------------
#[tokio::test]
async fn startup_model_probe_and_paid_tier_policy_work() {
    let mock = MockGeminiServer::start().await;
    let mut cfg = AppConfig::for_test();
    cfg.gemini_api_base_url = mock.base_url.clone();
    cfg.gemini_api_key = Some(Zeroizing::new("paid-key-probe-test".to_owned()));

    verify_gemini_models_startup(&cfg)
        .await
        .expect("model probe succeeds against mock 200");

    *mock.state.model_probe_status.lock().expect("status") = StatusCode::NOT_FOUND;
    assert!(verify_gemini_models_startup(&cfg).await.is_err());

    cfg.app_env = AppEnv::Production;
    cfg.gemini_paid_tier = false;
    assert!(cfg.validate_paid_tier_policy().is_err());
}

// ----------------------------------------------------------------------------
// 11. Zero-retention logging across /filter and /refine
// ----------------------------------------------------------------------------
#[tokio::test]
async fn zero_retention_logs_never_leak_payloads_secrets_or_ip_on_filter_and_refine() {
    let mock = MockGeminiServer::start().await;
    let now = 1_795_521_600;
    let (state, pool, _, cfg) = setup_test_env(&mock, now, 12_000, 10).await;
    seed_user(&pool, "u_log", "plus", 0, 0).await;
    let jwt = issue_jwt("u_log", &cfg, now);
    let app = build_router(state);

    let buffer = SharedLogBuffer::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_max_level(tracing::Level::INFO)
        .with_writer(buffer.clone())
        .finish();

    let secret_user_msg = "上司からの絶対に漏らしてはいけない極秘メッセージ本文XYZ";
    let secret_reply_msg = "推敲元の絶対に漏らしてはいけない返信文ABC";
    let boundary = "----tobariLogBoundary";
    let filter_body = build_multipart_body(boundary, Some(secret_user_msg), None, None, None);

    let run = async move {
        let res1 = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/filter")
                    .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                    .header("x-forwarded-for", "203.0.113.250")
                    .header(
                        header::CONTENT_TYPE,
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .body(Body::from(filter_body))
                    .expect("filter req"),
            )
            .await
            .expect("filter res");
        assert_eq!(res1.status(), StatusCode::OK);
        let _ = res1.into_body().collect().await.expect("consume sse");

        let res2 = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/v1/tobari/refine")
                    .header(header::AUTHORIZATION, format!("Bearer {jwt}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "summary": secret_user_msg,
                            "current_reply": secret_reply_msg,
                            "adjustment": "shorter"
                        })
                        .to_string(),
                    ))
                    .expect("refine req"),
            )
            .await
            .expect("refine res");
        assert_eq!(res2.status(), StatusCode::OK);
    };

    run.with_subscriber(subscriber).await;

    let raw_logs = {
        let guard = buffer.0.lock().expect("lock");
        String::from_utf8(guard.clone()).expect("utf8")
    };

    assert!(!raw_logs.contains(secret_user_msg));
    assert!(!raw_logs.contains(secret_reply_msg));
    assert!(!raw_logs.contains("203.0.113.250"));
    assert!(!raw_logs.contains("test-paid-gemini-api-key-123"));
    assert!(!raw_logs.contains("ご連絡ありがとうございます"));
    assert!(raw_logs.contains("tobari_filter_completed"));
    assert!(raw_logs.contains("tobari_refine_completed"));
}
