pub mod config;
pub mod db;
pub mod error;
pub mod migrations;
pub mod routes;
pub mod state;
pub mod telemetry;

use axum::{
    Router,
    http::{HeaderName, HeaderValue, Method, header},
    middleware,
    routing::get,
};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    sensitive_headers::{SetSensitiveRequestHeadersLayer, SetSensitiveResponseHeadersLayer},
};

use crate::state::AppState;

/// Build CORS middleware allowing configured PWA origins plus Capacitor WebView origins.
pub fn build_cors_layer(allowed_origins: &[String]) -> CorsLayer {
    let origin_values: Vec<HeaderValue> = allowed_origins
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "*")
        .filter_map(|origin| HeaderValue::from_str(origin).ok())
        .collect();

    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origin_values))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
            HeaderName::from_static("x-tobari-device-id"),
            HeaderName::from_static("x-request-id"),
        ])
        .expose_headers([HeaderName::from_static("x-request-id")])
}

/// Construct the Axum HTTP router with zero-retention logging, sensitive headers, and CORS.
pub fn build_router(state: AppState) -> Router {
    let cors = build_cors_layer(&state.config.cors_allowed_origins);

    Router::new()
        .route("/healthz", get(routes::health::healthz))
        .fallback(routes::not_found)
        .layer(middleware::from_fn(telemetry::zero_retention_request_log))
        .layer(cors)
        .layer(SetSensitiveResponseHeadersLayer::new([header::SET_COOKIE]))
        .layer(SetSensitiveRequestHeadersLayer::new([
            header::AUTHORIZATION,
            header::COOKIE,
            HeaderName::from_static("x-tobari-device-id"),
            HeaderName::from_static("stripe-signature"),
        ]))
        .with_state(state)
}
