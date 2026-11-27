use std::time::Instant;

use axum::{
    extract::{MatchedPath, Request, State},
    http::{HeaderName, HeaderValue, header},
    middleware::Next,
    response::Response,
};
use tracing_subscriber::EnvFilter;
use uuid::Uuid;

use crate::state::AppState;

const REQUEST_ID_HEADER: &str = "x-request-id";
const DEFAULT_LOG_FILTER: &str = "tobari_api=info,tower_http=warn";

/// Request-scoped correlation identifier exposed to handlers and response headers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RequestId(pub String);

/// Initialize structured JSON logging to stdout with zero-retention defaults.
pub fn init_tracing() {
    let filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(DEFAULT_LOG_FILTER));

    let _ = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_env_filter(filter)
        .try_init();
}

/// Extract a sanitized route template label without raw path params or query strings.
pub fn safe_route_label(matched_path: Option<&MatchedPath>) -> &str {
    matched_path
        .map(MatchedPath::as_str)
        .unwrap_or("<unmatched>")
}

/// Zero-retention HTTP access log middleware.
///
/// Logs strictly non-PII operational metadata (`request_id`, `method`, `route`,
/// `http_status`, `latency_ms`) and never reads headers, queries, raw paths,
/// request bodies, response bodies, `share_slug`, or email addresses.
pub async fn zero_retention_request_log(
    State(state): State<AppState>,
    mut req: Request,
    next: Next,
) -> Response {
    let request_id = extract_or_generate_request_id(req.headers());
    req.extensions_mut().insert(RequestId(request_id.clone()));
    let method = req.method().as_str().to_owned();
    let route = safe_route_label(req.extensions().get::<MatchedPath>()).to_owned();

    let started = Instant::now();
    let mut response = next.run(req).await;
    let latency_ms = started.elapsed().as_millis() as u64;
    let http_status = response.status().as_u16();

    if let Ok(header_val) = HeaderValue::from_str(&request_id) {
        response.headers_mut().insert(REQUEST_ID_HEADER, header_val);
    }

    let headers_mut = response.headers_mut();
    headers_mut.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers_mut.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    headers_mut.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers_mut.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"),
    );
    if state.config.app_env.is_production_like() {
        headers_mut.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        );
    }
    if !headers_mut.contains_key(header::CACHE_CONTROL) {
        headers_mut.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }

    tracing::info!(
        event = "http_request",
        request_id = %request_id,
        method = %method,
        route = %route,
        http_status = http_status,
        latency_ms = latency_ms,
    );

    response
}

fn extract_or_generate_request_id(headers: &axum::http::HeaderMap) -> String {
    if let Some(raw) = headers
        .get(REQUEST_ID_HEADER)
        .and_then(|value| value.to_str().ok())
    {
        let trimmed = raw.trim();
        if !trimmed.is_empty()
            && trimmed.len() <= 64
            && trimmed
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return trimmed.to_owned();
        }
    }

    format!("req_{}", Uuid::now_v7().simple())
}
