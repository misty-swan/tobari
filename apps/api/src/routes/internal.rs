use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
};
use subtle::ConstantTimeEq;

use crate::{
    cleanup::{CleanupReport, run_periodic_cleanup},
    error::ApiError,
    state::AppState,
};

/// `POST /internal/cleanup` — purge expired auth challenges, refresh tokens, and old IP buckets.
pub async fn post_cleanup(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<CleanupReport>, ApiError> {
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

    let provided_bytes = token.trim().as_bytes();
    let expected_bytes = expected.as_bytes();
    if provided_bytes.len() != expected_bytes.len()
        || !bool::from(provided_bytes.ct_eq(expected_bytes))
    {
        return Err(ApiError::unauthorized(
            "クリーンアップ認証トークンが無効です。",
        ));
    }

    let report = run_periodic_cleanup(&state.db, state.clock.now_unix_secs()).await?;
    Ok(Json(report))
}
