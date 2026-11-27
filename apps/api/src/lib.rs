pub mod auth;
pub mod billing;
pub mod cleanup;
pub mod clock;
pub mod config;
pub mod crypto;
pub mod db;
pub mod error;
pub mod image_prep;
pub mod llm;
pub mod mailer;
pub mod migrations;
pub mod oauth;
pub mod pipeline;
pub mod quota;
pub mod rate_limit;
pub mod routes;
pub mod state;
pub mod telemetry;

use axum::{
    Router,
    extract::DefaultBodyLimit,
    http::{HeaderName, HeaderValue, Method, header},
    middleware,
    routing::{delete, get, post},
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
        .route("/health", get(routes::health::healthz))
        .route("/v1/auth/magic-link", post(routes::auth::post_magic_link))
        .route("/v1/auth/session", post(routes::auth::post_session))
        .route("/v1/auth/refresh", post(routes::auth::post_refresh))
        .route("/v1/auth/logout", post(routes::auth::post_logout))
        .route("/v1/auth/me", delete(routes::auth::delete_me))
        .route(
            "/v1/status/me",
            get(routes::status::get_my_status).put(routes::status::put_my_status),
        )
        .route(
            "/v1/status/me/rotate-link",
            post(routes::status::post_rotate_link),
        )
        .route(
            "/v1/status/public/{share_slug}",
            get(routes::status::get_public_status),
        )
        .route(
            "/v1/status/following",
            get(routes::status::get_following_list).post(routes::status::post_following),
        )
        .route(
            "/v1/status/following/{id}",
            delete(routes::status::delete_following),
        )
        .route(
            "/v1/tobari/filter",
            post(routes::tobari::post_filter)
                .layer(DefaultBodyLimit::max(image_prep::MAX_UPLOAD_BYTES)),
        )
        .route("/v1/tobari/refine", post(routes::tobari::post_refine))
        .route("/v1/tobari/quota", get(routes::tobari::get_quota))
        .route("/v1/billing/checkout", post(routes::billing::post_checkout))
        .route("/v1/billing/portal", post(routes::billing::post_portal))
        .route(
            "/v1/webhooks/stripe",
            post(routes::billing::post_stripe_webhook).layer(DefaultBodyLimit::max(1024 * 1024)),
        )
        .route("/internal/cleanup", post(routes::internal::post_cleanup))
        .fallback(routes::not_found)
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            telemetry::zero_retention_request_log,
        ))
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
