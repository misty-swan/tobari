use std::net::SocketAddr;

use axum::{
    Extension, Json,
    extract::{ConnectInfo, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use libsql::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::{
        PlanTier, contains_unsafe_control_chars, encode_access_token, extract_anon_ip_burst_key,
        extract_authenticated_user,
    },
    clock::{JstPeriod, format_utc_iso8601},
    crypto::{decrypt_secret, encrypt_secret, generate_random_token, hmac_email_hash, sha256_hex},
    error::ApiError,
    state::AppState,
};

const MAX_EMAIL_LEN: usize = 254;
const MAX_DISPLAY_NAME_CHARS: usize = 30;
const INITIAL_TRIAL_COUNT: i64 = 3;
const MAX_MAGIC_LINK_TOKEN_LEN: usize = 256;
const MAX_OIDC_ID_TOKEN_LEN: usize = 8192;
const MAX_APPLE_AUTH_CODE_LEN: usize = 2048;
const MAX_REFRESH_TOKEN_LEN: usize = 256;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MagicLinkRequest {
    pub email: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AuthSessionRequest {
    pub provider: AuthProvider,
    pub token: String,
    #[serde(default)]
    pub authorization_code: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthProvider {
    Apple,
    Google,
    Email,
    Passkey,
}

impl AuthProvider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Apple => "apple",
            Self::Google => "google",
            Self::Email => "email",
            Self::Passkey => "passkey",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RefreshTokenRequest {
    pub refresh_token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthUserSummary {
    pub id: String,
    pub auth_provider: String,
    pub display_name: Option<String>,
    pub plan_tier: PlanTier,
    pub trial_hydrogen_remaining: u32,
    pub trial_refine_remaining: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthSessionResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: String,
    pub expires_in: u64,
    pub user: AuthUserSummary,
}

/// `POST /v1/auth/magic-link` — anti-enumeration email verification request.
pub async fn post_magic_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    body: Result<Json<MagicLinkRequest>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let peer_ip = peer.map(|Extension(ConnectInfo(addr))| addr.ip());
    let burst_key = extract_anon_ip_burst_key(&headers, peer_ip, &state, &period.daily_key);
    state
        .burst_limiter
        .check_and_record(&burst_key, now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはメールアドレスが不正です。")
    })?;

    let normalized_email = normalize_and_validate_email(&req.email)?;
    let email_hash = hmac_email_hash(&state.config.jwt_secret, &normalized_email);
    state
        .magic_link_email_limiter
        .check_and_record(&format!("ml_email:{email_hash}"), now_unix_secs)?;
    let raw_token = generate_random_token(32)?;
    let token_hash = sha256_hex(&raw_token);

    let challenge_id = Uuid::now_v7().hyphenated().to_string();
    let now_iso = format_utc_iso8601(now_unix_secs);
    let ttl = i64::try_from(state.config.magic_link_ttl_secs).unwrap_or(900);
    let expires_at = format_utc_iso8601(now_unix_secs.saturating_add(ttl));

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    conn.execute(
        "INSERT INTO auth_challenges (id, email_hash, token_hash, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5);",
        params![challenge_id, email_hash, token_hash, expires_at, now_iso],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    let magic_link_url = format!(
        "{}/auth/callback#token={raw_token}",
        state.config.app_public_url
    );
    if state
        .mailer
        .send_magic_link(&normalized_email, &magic_link_url)
        .await
        .is_err()
    {
        tracing::warn!(event = "magic_link_delivery_failed");
    }

    Ok(StatusCode::ACCEPTED)
}

/// `POST /v1/auth/session` — verify provider credentials and mint session tokens.
pub async fn post_session(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    body: Result<Json<AuthSessionRequest>, JsonRejection>,
) -> Result<Json<AuthSessionResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let peer_ip = peer.map(|Extension(ConnectInfo(addr))| addr.ip());
    let burst_key = extract_anon_ip_burst_key(&headers, peer_ip, &state, &period.daily_key);
    state
        .burst_limiter
        .check_and_record(&burst_key, now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;

    let token = req.token.trim();
    if token.is_empty() {
        return Err(ApiError::invalid_input("認証トークンを指定してください。"));
    }
    let max_token_len = match req.provider {
        AuthProvider::Email => MAX_MAGIC_LINK_TOKEN_LEN,
        AuthProvider::Apple | AuthProvider::Google => MAX_OIDC_ID_TOKEN_LEN,
        AuthProvider::Passkey => MAX_OIDC_ID_TOKEN_LEN,
    };
    if token.len() > max_token_len {
        return Err(ApiError::invalid_input("認証トークンの形式が不正です。"));
    }
    if req
        .authorization_code
        .as_deref()
        .map(str::trim)
        .is_some_and(|code| code.len() > MAX_APPLE_AUTH_CODE_LEN)
    {
        return Err(ApiError::invalid_input("認可コードの形式が不正です。"));
    }

    let requested_display_name = match req.display_name.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else if trimmed.chars().count() > MAX_DISPLAY_NAME_CHARS {
                return Err(ApiError::invalid_input(
                    "表示名は 30 文字以内で指定してください。",
                ));
            } else if contains_unsafe_control_chars(trimmed) {
                return Err(ApiError::invalid_input(
                    "表示名に使用できない制御文字が含まれています。",
                ));
            } else {
                Some(trimmed.to_owned())
            }
        }
        None => None,
    };

    let now_iso = format_utc_iso8601(now_unix_secs);

    let (provider_subject, apple_refresh_token_enc): (String, Option<String>) = match req.provider {
        AuthProvider::Passkey => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "PASSKEY_NOT_ENABLED",
                "Passkey 認証は現在準備中です。他のログイン方法をお使いください。",
            ));
        }
        AuthProvider::Email => {
            // Verified atomically inside transaction below.
            (String::new(), None)
        }
        AuthProvider::Apple => {
            let identity = state
                .oauth
                .verify_apple_id_token(token, &state.config, now_unix_secs)
                .await?;
            let enc_rt = match req
                .authorization_code
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(code) => {
                    let raw_rt = state
                        .oauth
                        .exchange_apple_authorization_code(
                            code,
                            Some(identity.audience.as_str()),
                            &state.config,
                            now_unix_secs,
                        )
                        .await?;
                    Some(encrypt_secret(
                        state.config.encryption_key_material(),
                        &raw_rt,
                    )?)
                }
                None => None,
            };
            (identity.subject, enc_rt)
        }
        AuthProvider::Google => {
            let identity = state
                .oauth
                .verify_google_id_token(token, &state.config, now_unix_secs)
                .await?;
            (identity.subject, None)
        }
    };

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let resolved_subject = if req.provider == AuthProvider::Email {
        let token_hash = sha256_hex(token);
        let mut challenge_rows = tx
            .query(
                "SELECT id, email_hash
                 FROM auth_challenges
                 WHERE token_hash = ?1
                   AND consumed_at IS NULL
                   AND expires_at > ?2
                 LIMIT 1;",
                params![token_hash, now_iso.clone()],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;

        let Some(row) = challenge_rows
            .next()
            .await
            .map_err(|_| ApiError::db_unavailable())?
        else {
            drop(challenge_rows);
            let _ = tx.rollback().await;
            return Err(ApiError::unauthorized(
                "ログインリンクが無効または期限切れです。もう一度送信してください。",
            ));
        };

        let challenge_id: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        let email_hash: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
        drop(challenge_rows);

        let affected = tx
            .execute(
                "UPDATE auth_challenges
                 SET consumed_at = ?1
                 WHERE id = ?2 AND consumed_at IS NULL;",
                params![now_iso.clone(), challenge_id],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;

        if affected != 1 {
            let _ = tx.rollback().await;
            return Err(ApiError::unauthorized(
                "ログインリンクはすでに使用済みです。",
            ));
        }

        email_hash
    } else {
        provider_subject
    };

    let provider_str = req.provider.as_str();
    let mut existing_rows = tx
        .query(
            "SELECT id, display_name, plan_tier, trial_hydrogen_remaining, trial_refine_remaining
             FROM users
             WHERE auth_provider = ?1 AND provider_subject = ?2
             LIMIT 1;",
            params![provider_str, resolved_subject.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let existing_row = existing_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let user_summary = if let Some(row) = existing_row {
        let user_id: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        let existing_name: Option<String> = row.get(1).map_err(|_| ApiError::db_unavailable())?;
        let plan_raw: String = row.get(2).map_err(|_| ApiError::db_unavailable())?;
        let trial_hydrogen: i64 = row.get(3).map_err(|_| ApiError::db_unavailable())?;
        let trial_refine: i64 = row.get(4).map_err(|_| ApiError::db_unavailable())?;
        drop(existing_rows);

        let next_display_name = existing_name.clone().or(requested_display_name.clone());
        let name_updated = existing_name.is_none() && next_display_name.is_some();

        if apple_refresh_token_enc.is_some() || name_updated {
            tx.execute(
                "UPDATE users
                 SET apple_refresh_token_enc = COALESCE(?1, apple_refresh_token_enc),
                     display_name = COALESCE(display_name, ?2),
                     updated_at = ?3
                 WHERE id = ?4;",
                params![
                    apple_refresh_token_enc,
                    requested_display_name,
                    now_iso.clone(),
                    user_id.clone()
                ],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;
        }

        let plan_tier = PlanTier::parse(&plan_raw).ok_or_else(ApiError::db_unavailable)?;
        AuthUserSummary {
            id: user_id,
            auth_provider: provider_str.to_owned(),
            display_name: next_display_name,
            plan_tier,
            trial_hydrogen_remaining: u32::try_from(trial_hydrogen.max(0)).unwrap_or(0),
            trial_refine_remaining: u32::try_from(trial_refine.max(0)).unwrap_or(0),
        }
    } else {
        drop(existing_rows);
        let user_id = Uuid::now_v7().hyphenated().to_string();
        tx.execute(
            "INSERT INTO users (
                 id, auth_provider, provider_subject, display_name, plan_tier,
                 trial_hydrogen_remaining, trial_refine_remaining, apple_refresh_token_enc,
                 created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'free', ?5, ?6, ?7, ?8, ?9);",
            params![
                user_id.clone(),
                provider_str,
                resolved_subject,
                requested_display_name.clone(),
                INITIAL_TRIAL_COUNT,
                INITIAL_TRIAL_COUNT,
                apple_refresh_token_enc,
                now_iso.clone(),
                now_iso.clone()
            ],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

        AuthUserSummary {
            id: user_id,
            auth_provider: provider_str.to_owned(),
            display_name: requested_display_name,
            plan_tier: PlanTier::Free,
            trial_hydrogen_remaining: 3,
            trial_refine_remaining: 3,
        }
    };

    let session = issue_session_in_tx(&tx, &state, user_summary, now_unix_secs, &now_iso).await?;
    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    Ok(Json(session))
}

/// `POST /v1/auth/refresh` — rotate refresh token and issue a fresh access token JWT.
pub async fn post_refresh(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    body: Result<Json<RefreshTokenRequest>, JsonRejection>,
) -> Result<Json<AuthSessionResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let peer_ip = peer.map(|Extension(ConnectInfo(addr))| addr.ip());
    let burst_key = extract_anon_ip_burst_key(&headers, peer_ip, &state, &period.daily_key);
    state
        .burst_limiter
        .check_and_record(&burst_key, now_unix_secs)?;

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはリフレッシュトークンが不正です。")
    })?;
    let raw_refresh_token = req.refresh_token.trim();
    if raw_refresh_token.is_empty() || raw_refresh_token.len() > MAX_REFRESH_TOKEN_LEN {
        return Err(ApiError::invalid_input(
            "リフレッシュトークンを指定してください。",
        ));
    }

    let token_hash = sha256_hex(raw_refresh_token);
    let now_iso = format_utc_iso8601(now_unix_secs);

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut rows = tx
        .query(
            "SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at,
                    u.auth_provider, u.display_name, u.plan_tier,
                    u.trial_hydrogen_remaining, u.trial_refine_remaining
             FROM refresh_tokens rt
             JOIN users u ON u.id = rt.user_id
             WHERE rt.token_hash = ?1
             LIMIT 1;",
            [token_hash],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? else {
        drop(rows);
        let _ = tx.rollback().await;
        return Err(ApiError::unauthorized("リフレッシュトークンが無効です。"));
    };

    let rt_id: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let user_id: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let expires_at: String = row.get(2).map_err(|_| ApiError::db_unavailable())?;
    let revoked_at: Option<String> = row.get(3).map_err(|_| ApiError::db_unavailable())?;
    let auth_provider: String = row.get(4).map_err(|_| ApiError::db_unavailable())?;
    let display_name: Option<String> = row.get(5).map_err(|_| ApiError::db_unavailable())?;
    let plan_raw: String = row.get(6).map_err(|_| ApiError::db_unavailable())?;
    let trial_hydrogen: i64 = row.get(7).map_err(|_| ApiError::db_unavailable())?;
    let trial_refine: i64 = row.get(8).map_err(|_| ApiError::db_unavailable())?;
    drop(rows);

    if revoked_at.is_some() {
        // Refresh token reuse detected: revoke all active sessions for this user.
        tx.execute(
            "UPDATE refresh_tokens
             SET revoked_at = ?1
             WHERE user_id = ?2 AND revoked_at IS NULL;",
            params![now_iso, user_id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
        tx.commit().await.map_err(|_| ApiError::db_unavailable())?;
        return Err(ApiError::unauthorized(
            "セッションの安全性確認のため再ログインが必要です。",
        ));
    }

    if expires_at <= now_iso {
        let _ = tx.rollback().await;
        return Err(ApiError::unauthorized(
            "セッションの有効期限が切れています。再度ログインしてください。",
        ));
    }

    let affected = tx
        .execute(
            "UPDATE refresh_tokens
             SET revoked_at = ?1
             WHERE id = ?2 AND revoked_at IS NULL;",
            params![now_iso.clone(), rt_id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    if affected != 1 {
        let _ = tx.rollback().await;
        return Err(ApiError::unauthorized("リフレッシュトークンが無効です。"));
    }

    let plan_tier = PlanTier::parse(&plan_raw).ok_or_else(ApiError::db_unavailable)?;
    let user_summary = AuthUserSummary {
        id: user_id,
        auth_provider,
        display_name,
        plan_tier,
        trial_hydrogen_remaining: u32::try_from(trial_hydrogen.max(0)).unwrap_or(0),
        trial_refine_remaining: u32::try_from(trial_refine.max(0)).unwrap_or(0),
    };

    let session = issue_session_in_tx(&tx, &state, user_summary, now_unix_secs, &now_iso).await?;
    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    Ok(Json(session))
}

/// `POST /v1/auth/logout` — revoke the caller's refresh token.
pub async fn post_logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<RefreshTokenRequest>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let now_iso = format_utc_iso8601(now_unix_secs);

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはリフレッシュトークンが不正です。")
    })?;
    let raw_refresh_token = req.refresh_token.trim();
    if raw_refresh_token.is_empty() || raw_refresh_token.len() > MAX_REFRESH_TOKEN_LEN {
        return Err(ApiError::invalid_input(
            "リフレッシュトークンを指定してください。",
        ));
    }

    let token_hash = sha256_hex(raw_refresh_token);
    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    conn.execute(
        "UPDATE refresh_tokens
         SET revoked_at = ?1
         WHERE token_hash = ?2 AND user_id = ?3 AND revoked_at IS NULL;",
        params![now_iso, token_hash, user.id],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /v1/auth/me` — revoke Apple token if applicable, then physically delete all user data.
pub async fn delete_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut rows = conn
        .query(
            "SELECT auth_provider, provider_subject, apple_refresh_token_enc
             FROM users
             WHERE id = ?1
             LIMIT 1;",
            [user.id.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? else {
        drop(rows);
        return Err(ApiError::unauthorized("該当するユーザーが見つかりません。"));
    };

    let auth_provider: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let provider_subject: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let apple_refresh_token_enc: Option<String> =
        row.get(2).map_err(|_| ApiError::db_unavailable())?;
    drop(rows);

    if auth_provider == "apple"
        && let Some(enc_token) = apple_refresh_token_enc.as_deref()
    {
        let raw_apple_rt = decrypt_secret(state.config.encryption_key_material(), enc_token)?;
        state
            .oauth
            .revoke_apple_refresh_token(&raw_apple_rt, &state.config, now_unix_secs)
            .await?;
    }

    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    tx.execute(
        "DELETE FROM usage_quotas WHERE subject_key = ?1;",
        [format!("user:{}", user.id)],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    if auth_provider == "email" {
        tx.execute(
            "DELETE FROM auth_challenges WHERE email_hash = ?1;",
            [provider_subject],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    }

    tx.execute("DELETE FROM users WHERE id = ?1;", [user.id])
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    Ok(StatusCode::NO_CONTENT)
}

async fn issue_session_in_tx(
    tx: &libsql::Transaction,
    state: &AppState,
    user: AuthUserSummary,
    now_unix_secs: i64,
    now_iso: &str,
) -> Result<AuthSessionResponse, ApiError> {
    let access_token = encode_access_token(
        &user.id,
        &state.config.jwt_secret,
        now_unix_secs,
        state.config.access_token_ttl_secs,
    )
    .map_err(|_| ApiError::internal_error("アクセストークンの生成に失敗しました。"))?;

    let raw_refresh_token = generate_random_token(32)?;
    let refresh_token_hash = sha256_hex(&raw_refresh_token);
    let rt_id = Uuid::now_v7().hyphenated().to_string();
    let rt_ttl = i64::try_from(state.config.refresh_token_ttl_secs).unwrap_or(2_592_000);
    let rt_expires_at = format_utc_iso8601(now_unix_secs.saturating_add(rt_ttl));

    tx.execute(
        "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5);",
        params![
            rt_id,
            user.id.clone(),
            refresh_token_hash,
            rt_expires_at,
            now_iso.to_owned()
        ],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    Ok(AuthSessionResponse {
        access_token,
        refresh_token: raw_refresh_token,
        token_type: "Bearer".to_owned(),
        expires_in: state.config.access_token_ttl_secs,
        user,
    })
}

fn normalize_and_validate_email(raw: &str) -> Result<String, ApiError> {
    let normalized = raw.trim().to_ascii_lowercase();
    if normalized.is_empty() || normalized.len() > MAX_EMAIL_LEN {
        return Err(ApiError::invalid_input(
            "有効なメールアドレスを指定してください。",
        ));
    }
    if normalized
        .chars()
        .any(|ch| ch.is_whitespace() || ch.is_control())
    {
        return Err(ApiError::invalid_input(
            "メールアドレスに空白や制御文字は含められません。",
        ));
    }
    let Some((local, domain)) = normalized.split_once('@') else {
        return Err(ApiError::invalid_input(
            "有効なメールアドレス形式で指定してください。",
        ));
    };
    if local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || local
            .chars()
            .any(|ch| matches!(ch, '<' | '>' | ',' | ';' | '"' | '\\'))
        || domain.is_empty()
        || domain.contains('@')
    {
        return Err(ApiError::invalid_input(
            "有効なメールアドレス形式で指定してください。",
        ));
    }

    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2
        || labels.iter().any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return Err(ApiError::invalid_input(
            "有効なメールアドレス形式で指定してください。",
        ));
    }

    let tld = labels.last().copied().unwrap_or("");
    if tld.len() < 2 || !tld.bytes().any(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::invalid_input(
            "有効なメールアドレス形式で指定してください。",
        ));
    }
    Ok(normalized)
}
