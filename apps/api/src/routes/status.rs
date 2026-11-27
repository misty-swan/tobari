use std::net::SocketAddr;

use axum::{
    Extension, Json,
    extract::{ConnectInfo, Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use libsql::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::{
        PlanTier, contains_unsafe_control_chars, extract_anon_ip_burst_key,
        extract_authenticated_user,
    },
    clock::{JstPeriod, format_utc_iso8601, is_valid_iso8601_timestamp},
    crypto::generate_random_token,
    error::ApiError,
    state::AppState,
};

const SHARE_SLUG_BYTES: usize = 18; // 144-bit URL-safe Base64 (24 chars)
const MIN_SHARE_SLUG_LEN: usize = 16;
const MAX_SHARE_SLUG_LEN: usize = 64;
const MAX_NICKNAME_CHARS: usize = 30;
const FREE_MAX_CONNECTIONS: u32 = 1;
const PLUS_MAX_CONNECTIONS: u32 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CurtainState {
    Open,
    Lowered,
}

impl CurtainState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Lowered => "lowered",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "open" => Some(Self::Open),
            "lowered" => Some(Self::Lowered),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PresetMessageCode {
    Resting,
    QuietNight,
    Focusing,
    Recharging,
    Available,
}

impl PresetMessageCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Resting => "resting",
            Self::QuietNight => "quiet_night",
            Self::Focusing => "focusing",
            Self::Recharging => "recharging",
            Self::Available => "available",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "resting" => Some(Self::Resting),
            "quiet_night" => Some(Self::QuietNight),
            "focusing" => Some(Self::Focusing),
            "recharging" => Some(Self::Recharging),
            "available" => Some(Self::Available),
            _ => None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TobariStatusPayload {
    pub curtain_state: CurtainState,
    pub battery_level: i64,
    pub preset_message_code: PresetMessageCode,
    #[serde(default)]
    pub expected_return_at: Option<String>,
    #[serde(default)]
    pub is_sharing_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MyStatusResponse {
    pub curtain_state: CurtainState,
    pub battery_level: u8,
    pub preset_message_code: PresetMessageCode,
    pub expected_return_at: Option<String>,
    pub share_slug: String,
    pub is_sharing_enabled: bool,
    pub follower_count: u32,
    pub max_followers: u32,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RotateLinkResponse {
    pub share_slug: String,
    pub revoked_follower_count: u32,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicStatusResponse {
    pub display_name: Option<String>,
    pub curtain_state: CurtainState,
    pub battery_level: u8,
    pub preset_message_code: PresetMessageCode,
    pub expected_return_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FollowingStatusItem {
    pub id: String,
    pub nickname: String,
    pub display_name: Option<String>,
    pub curtain_state: CurtainState,
    pub battery_level: u8,
    pub preset_message_code: PresetMessageCode,
    pub expected_return_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FollowingListResponse {
    pub items: Vec<FollowingStatusItem>,
    pub max_following: u32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateFollowingRequest {
    pub share_slug: String,
    pub nickname: String,
}

pub fn max_connections_for_tier(tier: PlanTier) -> u32 {
    match tier {
        PlanTier::Free => FREE_MAX_CONNECTIONS,
        PlanTier::Plus => PLUS_MAX_CONNECTIONS,
    }
}

/// `GET /v1/status/me` — load (or lazily initialize) the caller's curtain status & sharing link.
pub async fn get_my_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<MyStatusResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let now_iso = format_utc_iso8601(now_unix_secs);

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    ensure_status_row(&conn, &user.id, &now_iso).await?;
    let status = load_my_status(&conn, &user.id, user.plan_tier).await?;
    Ok(Json(status))
}

/// `PUT /v1/status/me` — update curtain state, battery level, preset message, and sharing toggle.
pub async fn put_my_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<TobariStatusPayload>, JsonRejection>,
) -> Result<Json<MyStatusResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let now_iso = format_utc_iso8601(now_unix_secs);

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;

    if !(1..=5).contains(&req.battery_level) {
        return Err(ApiError::invalid_input(
            "battery_level は 1〜5 の整数で指定してください。",
        ));
    }

    let normalized_return_at = match req.expected_return_at.as_deref().map(str::trim) {
        Some("") | None => None,
        Some(raw) => {
            if !is_valid_iso8601_timestamp(raw) {
                return Err(ApiError::invalid_input(
                    "expected_return_at は有効な ISO-8601 日時形式で指定してください。",
                ));
            }
            Some(raw.to_owned())
        }
    };

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    ensure_status_row(&conn, &user.id, &now_iso).await?;

    conn.execute(
        "UPDATE tobari_statuses
         SET curtain_state = ?1,
             battery_level = ?2,
             preset_message_code = ?3,
             expected_return_at = ?4,
             is_sharing_enabled = ?5,
             updated_at = ?6
         WHERE user_id = ?7;",
        params![
            req.curtain_state.as_str(),
            req.battery_level,
            req.preset_message_code.as_str(),
            normalized_return_at,
            if req.is_sharing_enabled { 1_i64 } else { 0_i64 },
            now_iso,
            user.id.clone()
        ],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    let status = load_my_status(&conn, &user.id, user.plan_tier).await?;
    Ok(Json(status))
}

/// `POST /v1/status/me/rotate-link` — rotate `share_slug` and silently disconnect all followers.
pub async fn post_rotate_link(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RotateLinkResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let now_iso = format_utc_iso8601(now_unix_secs);
    let new_slug = generate_random_token(SHARE_SLUG_BYTES)?;

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    ensure_status_row(&conn, &user.id, &now_iso).await?;

    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    tx.execute(
        "UPDATE tobari_statuses
         SET share_slug = ?1,
             updated_at = ?2
         WHERE user_id = ?3;",
        params![new_slug.clone(), now_iso.clone(), user.id.clone()],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    let revoked = tx
        .execute(
            "DELETE FROM status_followers WHERE target_user_id = ?1;",
            [user.id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    Ok(Json(RotateLinkResponse {
        share_slug: new_slug,
        revoked_follower_count: u32::try_from(revoked).unwrap_or(u32::MAX),
        updated_at: now_iso,
    }))
}

/// `GET /v1/status/public/{share_slug}` — unauthenticated view of an active shared status.
pub async fn get_public_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    Path(share_slug): Path<String>,
) -> Result<Json<PublicStatusResponse>, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let peer_ip = peer.map(|Extension(ConnectInfo(addr))| addr.ip());
    let burst_key = extract_anon_ip_burst_key(&headers, peer_ip, &state, &period.daily_key);
    state
        .burst_limiter
        .check_and_record(&burst_key, now_unix_secs)?;

    let slug = share_slug.trim();
    if !is_valid_share_slug(slug) {
        return Err(ApiError::not_found_with(
            "STATUS_NOT_FOUND",
            "共有リンクが見つからないか、共有が停止されています。",
        ));
    }

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut rows = conn
        .query(
            "SELECT u.display_name, ts.curtain_state, ts.battery_level,
                    ts.preset_message_code, ts.expected_return_at, ts.updated_at
             FROM tobari_statuses ts
             JOIN users u ON u.id = ts.user_id
             WHERE ts.share_slug = ?1 AND ts.is_sharing_enabled = 1
             LIMIT 1;",
            [slug],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? else {
        return Err(ApiError::not_found_with(
            "STATUS_NOT_FOUND",
            "共有リンクが見つからないか、共有が停止されています。",
        ));
    };

    let display_name: Option<String> = row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let curtain_raw: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let battery_raw: i64 = row.get(2).map_err(|_| ApiError::db_unavailable())?;
    let preset_raw: String = row.get(3).map_err(|_| ApiError::db_unavailable())?;
    let expected_return_at: Option<String> = row.get(4).map_err(|_| ApiError::db_unavailable())?;
    let updated_at: String = row.get(5).map_err(|_| ApiError::db_unavailable())?;

    let curtain_state = CurtainState::parse(&curtain_raw).ok_or_else(ApiError::db_unavailable)?;
    let preset_message_code =
        PresetMessageCode::parse(&preset_raw).ok_or_else(ApiError::db_unavailable)?;
    let battery_level = u8::try_from(battery_raw.clamp(1, 5)).unwrap_or(3);

    Ok(Json(PublicStatusResponse {
        display_name,
        curtain_state,
        battery_level,
        preset_message_code,
        expected_return_at,
        updated_at,
    }))
}

/// `GET /v1/status/following` — list contacts registered in the user's "結び" tab.
pub async fn get_following_list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<FollowingListResponse>, ApiError> {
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
            "SELECT sf.id, sf.nickname, u.display_name, ts.curtain_state, ts.battery_level,
                    ts.preset_message_code, ts.expected_return_at, ts.updated_at
             FROM status_followers sf
             JOIN tobari_statuses ts ON ts.user_id = sf.target_user_id
             JOIN users u ON u.id = sf.target_user_id
             WHERE sf.follower_user_id = ?1
               AND ts.is_sharing_enabled = 1
             ORDER BY sf.created_at ASC;",
            [user.id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut items = Vec::new();
    while let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? {
        let id: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        let nickname: String = row.get(1).map_err(|_| ApiError::db_unavailable())?;
        let display_name: Option<String> = row.get(2).map_err(|_| ApiError::db_unavailable())?;
        let curtain_raw: String = row.get(3).map_err(|_| ApiError::db_unavailable())?;
        let battery_raw: i64 = row.get(4).map_err(|_| ApiError::db_unavailable())?;
        let preset_raw: String = row.get(5).map_err(|_| ApiError::db_unavailable())?;
        let expected_return_at: Option<String> =
            row.get(6).map_err(|_| ApiError::db_unavailable())?;
        let updated_at: String = row.get(7).map_err(|_| ApiError::db_unavailable())?;

        let curtain_state =
            CurtainState::parse(&curtain_raw).ok_or_else(ApiError::db_unavailable)?;
        let preset_message_code =
            PresetMessageCode::parse(&preset_raw).ok_or_else(ApiError::db_unavailable)?;
        let battery_level = u8::try_from(battery_raw.clamp(1, 5)).unwrap_or(3);

        items.push(FollowingStatusItem {
            id,
            nickname,
            display_name,
            curtain_state,
            battery_level,
            preset_message_code,
            expected_return_at,
            updated_at,
        });
    }

    Ok(Json(FollowingListResponse {
        items,
        max_following: max_connections_for_tier(user.plan_tier),
    }))
}

/// `POST /v1/status/following` — register a trusted contact by `share_slug` and local `nickname`.
pub async fn post_following(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<CreateFollowingRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<FollowingStatusItem>), ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let now_iso = format_utc_iso8601(now_unix_secs);

    let Json(req) = body.map_err(|_| {
        ApiError::invalid_input("リクエスト JSON の形式またはフィールド値が不正です。")
    })?;

    let slug = req.share_slug.trim();
    if !is_valid_share_slug(slug) {
        return Err(ApiError::invalid_input(
            "share_slug は 16〜64 文字の英数字・記号（-_）で指定してください。",
        ));
    }

    let nickname = req.nickname.trim();
    let nickname_len = nickname.chars().count();
    if nickname_len == 0 || nickname_len > MAX_NICKNAME_CHARS {
        return Err(ApiError::invalid_input(
            "呼び名（nickname）は 1〜30 文字で指定してください。",
        ));
    }
    if contains_unsafe_control_chars(nickname) {
        return Err(ApiError::invalid_input(
            "呼び名（nickname）に使用できない制御文字が含まれています。",
        ));
    }

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let mut target_rows = tx
        .query(
            "SELECT ts.user_id, u.display_name, u.plan_tier, ts.curtain_state, ts.battery_level,
                    ts.preset_message_code, ts.expected_return_at, ts.updated_at
             FROM tobari_statuses ts
             JOIN users u ON u.id = ts.user_id
             WHERE ts.share_slug = ?1 AND ts.is_sharing_enabled = 1
             LIMIT 1;",
            [slug],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let Some(target_row) = target_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
    else {
        drop(target_rows);
        let _ = tx.rollback().await;
        return Err(ApiError::not_found_with(
            "STATUS_NOT_FOUND",
            "共有リンクが見つからないか、共有が停止されています。",
        ));
    };

    let target_user_id: String = target_row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let target_display_name: Option<String> =
        target_row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let target_plan_raw: String = target_row.get(2).map_err(|_| ApiError::db_unavailable())?;
    let curtain_raw: String = target_row.get(3).map_err(|_| ApiError::db_unavailable())?;
    let battery_raw: i64 = target_row.get(4).map_err(|_| ApiError::db_unavailable())?;
    let preset_raw: String = target_row.get(5).map_err(|_| ApiError::db_unavailable())?;
    let expected_return_at: Option<String> =
        target_row.get(6).map_err(|_| ApiError::db_unavailable())?;
    let updated_at: String = target_row.get(7).map_err(|_| ApiError::db_unavailable())?;
    drop(target_rows);

    if target_user_id == user.id {
        let _ = tx.rollback().await;
        return Err(ApiError::conflict(
            "SELF_FOLLOW_NOT_ALLOWED",
            "自分自身の共有リンクは登録できません。",
        ));
    }

    let mut dup_rows = tx
        .query(
            "SELECT 1 FROM status_followers WHERE follower_user_id = ?1 AND target_user_id = ?2 LIMIT 1;",
            params![user.id.clone(), target_user_id.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let already_following = dup_rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .is_some();
    drop(dup_rows);

    if already_following {
        let _ = tx.rollback().await;
        return Err(ApiError::conflict(
            "ALREADY_FOLLOWING",
            "この相手はすでに「結び」に登録されています。",
        ));
    }

    let caller_following_count = count_rows_in_tx(
        &tx,
        "SELECT COUNT(*) FROM status_followers WHERE follower_user_id = ?1;",
        &user.id,
    )
    .await?;
    let caller_limit = u64::from(max_connections_for_tier(user.plan_tier));
    if caller_following_count >= caller_limit {
        let _ = tx.rollback().await;
        return Err(ApiError::forbidden(
            "FOLLOWING_LIMIT_REACHED",
            format!(
                "「結び」の登録上限（{caller_limit}名）に達しています。『帳・極』で最大5名まで登録できます。"
            ),
        ));
    }

    let target_tier = PlanTier::parse(&target_plan_raw).ok_or_else(ApiError::db_unavailable)?;
    let target_follower_count = count_rows_in_tx(
        &tx,
        "SELECT COUNT(*) FROM status_followers WHERE target_user_id = ?1;",
        &target_user_id,
    )
    .await?;
    let target_limit = u64::from(max_connections_for_tier(target_tier));
    if target_follower_count >= target_limit {
        let _ = tx.rollback().await;
        return Err(ApiError::forbidden(
            "TARGET_FOLLOWER_LIMIT_REACHED",
            "相手の「結び」受け入れ上限に達しているため登録できません。",
        ));
    }

    let follower_id = Uuid::now_v7().hyphenated().to_string();
    tx.execute(
        "INSERT INTO status_followers (id, follower_user_id, target_user_id, nickname, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5);",
        params![
            follower_id.clone(),
            user.id,
            target_user_id,
            nickname.to_owned(),
            now_iso
        ],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;

    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    let curtain_state = CurtainState::parse(&curtain_raw).ok_or_else(ApiError::db_unavailable)?;
    let preset_message_code =
        PresetMessageCode::parse(&preset_raw).ok_or_else(ApiError::db_unavailable)?;
    let battery_level = u8::try_from(battery_raw.clamp(1, 5)).unwrap_or(3);

    Ok((
        StatusCode::CREATED,
        Json(FollowingStatusItem {
            id: follower_id,
            nickname: nickname.to_owned(),
            display_name: target_display_name,
            curtain_state,
            battery_level,
            preset_message_code,
            expected_return_at,
            updated_at,
        }),
    ))
}

/// `DELETE /v1/status/following/{id}` — silently unfollow a contact.
pub async fn delete_following(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let now_unix_secs = state.clock.now_unix_secs();
    let user = extract_authenticated_user(&headers, &state).await?;
    state
        .burst_limiter
        .check_and_record(&format!("user:{}", user.id), now_unix_secs)?;
    let trimmed_id = id.trim();
    if trimmed_id.is_empty() {
        return Err(ApiError::not_found_with(
            "FOLLOWING_NOT_FOUND",
            "対象の登録が見つかりません。",
        ));
    }

    let conn = state
        .db
        .connect()
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let affected = conn
        .execute(
            "DELETE FROM status_followers WHERE id = ?1 AND follower_user_id = ?2;",
            params![trimmed_id, user.id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    if affected == 0 {
        return Err(ApiError::not_found_with(
            "FOLLOWING_NOT_FOUND",
            "対象の登録が見つかりません。",
        ));
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn ensure_status_row(
    conn: &libsql::Connection,
    user_id: &str,
    now_iso: &str,
) -> Result<(), ApiError> {
    let share_slug = generate_random_token(SHARE_SLUG_BYTES)?;
    conn.execute(
        "INSERT OR IGNORE INTO tobari_statuses (user_id, share_slug, updated_at)
         VALUES (?1, ?2, ?3);",
        params![user_id, share_slug, now_iso],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;
    Ok(())
}

async fn load_my_status(
    conn: &libsql::Connection,
    user_id: &str,
    plan_tier: PlanTier,
) -> Result<MyStatusResponse, ApiError> {
    let mut rows = conn
        .query(
            "SELECT curtain_state, battery_level, preset_message_code, expected_return_at,
                    share_slug, is_sharing_enabled, updated_at,
                    (SELECT COUNT(*) FROM status_followers WHERE target_user_id = ?1) AS follower_count
             FROM tobari_statuses
             WHERE user_id = ?1
             LIMIT 1;",
            [user_id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let row = rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .ok_or_else(ApiError::db_unavailable)?;

    let curtain_raw: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
    let battery_raw: i64 = row.get(1).map_err(|_| ApiError::db_unavailable())?;
    let preset_raw: String = row.get(2).map_err(|_| ApiError::db_unavailable())?;
    let expected_return_at: Option<String> = row.get(3).map_err(|_| ApiError::db_unavailable())?;
    let share_slug: String = row.get(4).map_err(|_| ApiError::db_unavailable())?;
    let is_sharing_raw: i64 = row.get(5).map_err(|_| ApiError::db_unavailable())?;
    let updated_at: String = row.get(6).map_err(|_| ApiError::db_unavailable())?;
    let follower_count_raw: i64 = row.get(7).map_err(|_| ApiError::db_unavailable())?;

    let curtain_state = CurtainState::parse(&curtain_raw).ok_or_else(ApiError::db_unavailable)?;
    let preset_message_code =
        PresetMessageCode::parse(&preset_raw).ok_or_else(ApiError::db_unavailable)?;
    let battery_level = u8::try_from(battery_raw.clamp(1, 5)).unwrap_or(3);

    Ok(MyStatusResponse {
        curtain_state,
        battery_level,
        preset_message_code,
        expected_return_at,
        share_slug,
        is_sharing_enabled: is_sharing_raw != 0,
        follower_count: u32::try_from(follower_count_raw.max(0)).unwrap_or(0),
        max_followers: max_connections_for_tier(plan_tier),
        updated_at,
    })
}

async fn count_rows_in_tx(
    tx: &libsql::Transaction,
    sql: &str,
    param: &str,
) -> Result<u64, ApiError> {
    let mut rows = tx
        .query(sql, [param])
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    let count: i64 = rows
        .next()
        .await
        .map_err(|_| ApiError::db_unavailable())?
        .map(|row| row.get(0))
        .transpose()
        .map_err(|_| ApiError::db_unavailable())?
        .unwrap_or(0);
    drop(rows);
    Ok(u64::try_from(count.max(0)).unwrap_or(0))
}

fn is_valid_share_slug(slug: &str) -> bool {
    let len = slug.len();
    (MIN_SHARE_SLUG_LEN..=MAX_SHARE_SLUG_LEN).contains(&len)
        && slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
