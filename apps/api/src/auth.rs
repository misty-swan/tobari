use std::net::IpAddr;

use axum::http::{HeaderMap, header};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{error::ApiError, quota::hash_guest_ip, state::AppState};

const JWT_ISSUER: &str = "tobari-api";
const JWT_AUDIENCE: &str = "tobari-app";
const JWT_TOKEN_USE: &str = "access";

/// Subscription plan tier stored in `users.plan_tier`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanTier {
    Free,
    Plus,
}

impl PlanTier {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "free" => Some(Self::Free),
            "plus" => Some(Self::Plus),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Free => "free",
            Self::Plus => "plus",
        }
    }
}

/// Caller tier serialized in `QuotaResponse` and SSE `event: meta`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallerTier {
    Guest,
    Free,
    Plus,
}

impl CallerTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Guest => "guest",
            Self::Free => "free",
            Self::Plus => "plus",
        }
    }
}

/// Standard access token JWT claims issued by tobari API.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessTokenClaims {
    pub sub: String,
    pub exp: u64,
    pub iat: u64,
    pub iss: String,
    pub aud: String,
    pub token_use: String,
}

/// Encode an HS256 access token JWT (primarily used by auth routes & integration tests).
pub fn encode_access_token(
    user_id: &str,
    jwt_secret: &str,
    now_unix_secs: i64,
    ttl_secs: u64,
) -> Result<String, jsonwebtoken::errors::Error> {
    let iat = u64::try_from(now_unix_secs.max(0)).unwrap_or(0);
    let claims = AccessTokenClaims {
        sub: user_id.to_owned(),
        exp: iat.saturating_add(ttl_secs),
        iat,
        iss: JWT_ISSUER.to_owned(),
        aud: JWT_AUDIENCE.to_owned(),
        token_use: JWT_TOKEN_USE.to_owned(),
    };
    let key = EncodingKey::from_secret(jwt_secret.as_bytes())?;
    encode(&Header::new(Algorithm::HS256), &claims, &key)
}

/// Verify an HS256 access token JWT against issuer, audience, token_use, and current clock.
pub fn verify_access_token(
    token: &str,
    jwt_secret: &str,
    now_unix_secs: i64,
) -> Result<AccessTokenClaims, ApiError> {
    let key = DecodingKey::from_secret(jwt_secret.as_bytes())
        .map_err(|_| ApiError::internal_error("認証設定エラーが発生しました。"))?;

    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = false;
    validation.validate_nbf = false;
    validation.set_issuer(&[JWT_ISSUER]);
    validation.set_audience(&[JWT_AUDIENCE]);

    let token_data = decode::<AccessTokenClaims>(token, &key, &validation)
        .map_err(|_| ApiError::unauthorized("認証トークンが無効または期限切れです。"))?;

    let claims = token_data.claims;
    if claims.token_use != JWT_TOKEN_USE || claims.sub.trim().is_empty() {
        return Err(ApiError::unauthorized("認証トークンが無効です。"));
    }

    let now_u64 = u64::try_from(now_unix_secs).unwrap_or(0);
    if now_unix_secs < 0 || claims.exp <= now_u64 {
        return Err(ApiError::unauthorized(
            "認証トークンの有効期限が切れています。",
        ));
    }

    Ok(claims)
}

/// Authenticated user record loaded from `users`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedUser {
    pub id: String,
    pub auth_provider: String,
    pub display_name: Option<String>,
    pub plan_tier: PlanTier,
    pub trial_hydrogen_remaining: u32,
    pub trial_refine_remaining: u32,
}

/// Resolved request caller (either anonymous device guest or authenticated user).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Caller {
    Guest {
        device_id: String,
        subject_key: String,
        ip_hash: String,
    },
    User(AuthenticatedUser),
}

impl Caller {
    pub fn tier(&self) -> CallerTier {
        match self {
            Self::Guest { .. } => CallerTier::Guest,
            Self::User(u) => match u.plan_tier {
                PlanTier::Free => CallerTier::Free,
                PlanTier::Plus => CallerTier::Plus,
            },
        }
    }

    pub fn subject_key(&self) -> String {
        match self {
            Self::Guest { subject_key, .. } => subject_key.clone(),
            Self::User(u) => format!("user:{}", u.id),
        }
    }
}

/// Resolve caller for endpoints supporting both Bearer JWT and `X-Tobari-Device-Id` guests.
///
/// If an `Authorization` header is present, it MUST be a valid Bearer JWT belonging to an
/// existing user; invalid tokens are never silently downgraded to guest access.
pub async fn extract_caller_allow_guest(
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
    state: &AppState,
    daily_key: &str,
) -> Result<Caller, ApiError> {
    if headers.contains_key(header::AUTHORIZATION) {
        let user = extract_authenticated_user(headers, state).await?;
        return Ok(Caller::User(user));
    }

    let raw_device_id = headers
        .get("x-tobari-device-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::unauthorized(
                "認証トークンまたは X-Tobari-Device-Id ヘッダを指定してください。",
            )
        })?;

    let parsed = Uuid::parse_str(raw_device_id).map_err(|_| {
        ApiError::invalid_device_id("X-Tobari-Device-Id は有効な UUID 形式で指定してください。")
    })?;
    let device_id = parsed.hyphenated().to_string();
    let subject_key = format!("guest:{device_id}");
    let ip_hash = extract_client_ip_hash(headers, peer_ip, state, daily_key);

    Ok(Caller::Guest {
        device_id,
        subject_key,
        ip_hash,
    })
}

/// Resolve an authenticated user strictly from `Authorization: Bearer <jwt>`.
pub async fn extract_authenticated_user(
    headers: &HeaderMap,
    state: &AppState,
) -> Result<AuthenticatedUser, ApiError> {
    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .ok_or_else(|| ApiError::unauthorized("認証が必要です。"))?;

    let (scheme, token) = auth_header
        .split_once(' ')
        .ok_or_else(|| ApiError::unauthorized("Authorization ヘッダの形式が不正です。"))?;
    if !scheme.eq_ignore_ascii_case("bearer") || token.trim().is_empty() {
        return Err(ApiError::unauthorized(
            "Bearer トークンを指定してください。",
        ));
    }

    let now_unix_secs = state.clock.now_unix_secs();
    let claims = verify_access_token(token.trim(), &state.config.jwt_secret, now_unix_secs)?;
    load_user_by_id(&state.db, &claims.sub).await
}

pub(crate) async fn load_user_by_id(
    db: &crate::db::DbPool,
    user_id: &str,
) -> Result<AuthenticatedUser, ApiError> {
    let conn = db.connect().await.map_err(|_| ApiError::db_unavailable())?;
    let mut rows = conn
        .query(
            "SELECT id, auth_provider, display_name, plan_tier, trial_hydrogen_remaining, trial_refine_remaining
             FROM users
             WHERE id = ?1
             LIMIT 1;",
            [user_id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let row = rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .ok_or_else(|| ApiError::unauthorized("該当するユーザーが見つかりません。"))?;

    let id: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let auth_provider: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let display_name: Option<String> = row.get(2).map_err(|_| ApiError::db_unavailable())?;
    let plan_raw: String = row.get(3).map_err(|_| ApiError::db_unavailable())?;
    let trial_hydrogen: i64 = row.get(4).map_err(|_| ApiError::db_unavailable())?;
    let trial_refine: i64 = row.get(5).map_err(|_| ApiError::db_unavailable())?;

    let plan_tier = PlanTier::parse(&plan_raw).ok_or_else(ApiError::db_unavailable)?;

    Ok(AuthenticatedUser {
        id,
        auth_provider,
        display_name,
        plan_tier,
        trial_hydrogen_remaining: u32::try_from(trial_hydrogen.max(0)).unwrap_or(0),
        trial_refine_remaining: u32::try_from(trial_refine.max(0)).unwrap_or(0),
    })
}

/// Compute a daily-salted anonymized HMAC-SHA256 client IP hash.
pub fn extract_client_ip_hash(
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
    state: &AppState,
    daily_key: &str,
) -> String {
    let raw_ip = extract_client_ip(headers, peer_ip, state.config.trusted_proxy_hops);
    hash_guest_ip(state.config.ip_hash_secret.as_bytes(), daily_key, &raw_ip)
}

/// Build an anonymized per-IP burst limiter key for unauthenticated endpoints.
pub fn extract_anon_ip_burst_key(
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
    state: &AppState,
    daily_key: &str,
) -> String {
    let ip_hash = extract_client_ip_hash(headers, peer_ip, state, daily_key);
    format!("anon_ip:{ip_hash}")
}

/// Extract client IP using trusted proxy hop count from the right-most `X-Forwarded-For` chain.
///
/// Behind Google Cloud Run (1 trusted proxy hop), GFE appends the true TCP client IP at the
/// right end of `X-Forwarded-For`, defeating left-most header spoofing and multi-header smuggling.
pub fn extract_client_ip(
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
    trusted_proxy_hops: usize,
) -> String {
    if trusted_proxy_hops > 0 {
        let xff_entries: Vec<&str> = headers
            .get_all("x-forwarded-for")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|raw| raw.split(','))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if !xff_entries.is_empty() {
            let idx = xff_entries.len().saturating_sub(trusted_proxy_hops);
            return xff_entries[idx].to_owned();
        }
    }

    if let Some(ip) = peer_ip {
        return ip.to_string();
    }

    "unknown".to_owned()
}

/// Returns `true` if `value` contains control characters or Unicode bidirectional overrides.
pub fn contains_unsafe_control_chars(value: &str) -> bool {
    value.chars().any(|ch| {
        ch.is_control()
            || matches!(
                ch,
                '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
            )
    })
}
