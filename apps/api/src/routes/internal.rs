use std::net::SocketAddr;

use axum::{
    Extension, Json,
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode, header},
};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::{
    auth::extract_client_ip_hash,
    cleanup::{CleanupReport, run_periodic_cleanup},
    clock::JstPeriod,
    error::ApiError,
    state::AppState,
};

/// `POST /internal/cleanup` — purge expired auth challenges, refresh tokens, and old IP buckets.
pub async fn post_cleanup(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
) -> Result<Json<CleanupReport>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let peer_ip = peer.map(|Extension(ConnectInfo(addr))| addr.ip());
    let ip_hash = extract_client_ip_hash(&headers, peer_ip, &state, &period.daily_key);
    state
        .burst_limiter
        .check_and_record(&format!("internal_cleanup:{ip_hash}"), now_unix_secs)?;

    let expected = state
        .config
        .cleanup_bearer_token
        .as_deref()
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "CLEANUP_UNAVAILABLE",
                "定期クリーンアップ認証トークンが設定されていません。",
            )
        })?;

    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .ok_or_else(|| ApiError::unauthorized("認証が必要です。"))?;

    let (scheme, token) = auth_header
        .split_once(' ')
        .ok_or_else(|| ApiError::unauthorized("Authorization ヘッダの形式が不正です。"))?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return Err(ApiError::unauthorized(
            "Bearer トークンを指定してください。",
        ));
    }

    let provided_digest = Sha256::digest(token.trim().as_bytes());
    let expected_digest = Sha256::digest(expected.as_bytes());
    if !bool::from(provided_digest.ct_eq(&expected_digest)) {
        return Err(ApiError::unauthorized(
            "クリーンアップ認証トークンが無効です。",
        ));
    }

    let report = run_periodic_cleanup(&state.db, now_unix_secs).await?;
    Ok(Json(report))
}
