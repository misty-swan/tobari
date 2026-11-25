use std::fmt::Write as _;

use hmac::{Hmac, KeyInit, Mac};
use libsql::params;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::{
    auth::{AuthenticatedUser, Caller, CallerTier, PlanTier},
    clock::JstPeriod,
    db::DbPool,
    error::ApiError,
};

type HmacSha256 = Hmac<Sha256>;

pub const FREE_DAILY_LIMIT: u32 = 3;
pub const GUEST_IP_DAILY_LIMIT: u32 = 15;
pub const FAIR_USE_DAILY_LIMIT: u32 = 50;
pub const FAIR_USE_MONTHLY_LIMIT: u32 = 500;

/// Current usage counters for a caller in the active JST day & month.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QuotaSnapshot {
    pub daily_filter: u32,
    pub daily_refine: u32,
    pub monthly_filter: u32,
    pub monthly_refine: u32,
    pub guest_ip_count: u32,
}

impl QuotaSnapshot {
    pub fn daily_total(&self) -> u32 {
        self.daily_filter.saturating_add(self.daily_refine)
    }

    pub fn monthly_total(&self) -> u32 {
        self.monthly_filter.saturating_add(self.monthly_refine)
    }

    pub fn is_fair_use_active_for_plus(&self) -> bool {
        self.daily_total() >= FAIR_USE_DAILY_LIMIT || self.monthly_total() >= FAIR_USE_MONTHLY_LIMIT
    }
}

/// Execution strategy for `POST /v1/tobari/filter` determined from caller tier & quota.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterExecutionPlan {
    /// Single-request `gemini-3.5-flash-lite` combined mode (guest, free w/o trial, or fair-use).
    CombinedFlashLite { fair_use_active: bool },
    /// Two-stage parallel mode (`3.5-flash-lite` Stage 1 || `4-hydrogen` Stage 2).
    ParallelTwoStage { consume_trial_hydrogen: bool },
}

/// Execution strategy for `POST /v1/tobari/refine`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefineExecutionPlan {
    /// `gemini-4-hydrogen` with automatic `3.5-flash-lite` fallback on error/timeout.
    HydrogenWithFallback { consume_trial_refine: bool },
    /// Direct `gemini-3.5-flash-lite` when paid fair-use threshold is active.
    DirectFlashLite,
}

/// JSON response payload for `GET /v1/tobari/quota` matching `openapi.yaml` (`QuotaResponse`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuotaResponse {
    pub tier: CallerTier,
    pub daily_limit: Option<u32>,
    pub used_today: u32,
    pub remaining_today: Option<u32>,
    pub trial_hydrogen_remaining: u32,
    pub trial_refine_remaining: u32,
    pub fair_use_active: bool,
    pub reset_at: String,
}

/// Compute a daily-salted HMAC-SHA256 digest of a guest client IP so raw IPs are never stored.
pub fn hash_guest_ip(secret: &[u8], daily_key: &str, raw_ip: &str) -> String {
    let mut salt_mac =
        HmacSha256::new_from_slice(secret).expect("HMAC-SHA256 accepts any key length");
    salt_mac.update(b"tobari:guest-ip-salt:");
    salt_mac.update(daily_key.as_bytes());
    let daily_salt = salt_mac.finalize().into_bytes();

    let mut ip_mac =
        HmacSha256::new_from_slice(&daily_salt).expect("HMAC-SHA256 accepts any key length");
    ip_mac.update(raw_ip.trim().to_ascii_lowercase().as_bytes());
    let digest = ip_mac.finalize().into_bytes();

    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

/// Load current daily/monthly usage counters and guest IP bucket count from Turso/SQLite.
pub async fn load_quota_snapshot(
    db: &DbPool,
    caller: &Caller,
    period: &JstPeriod,
) -> Result<QuotaSnapshot, ApiError> {
    let conn = db.connect().await.map_err(|_| ApiError::db_unavailable())?;
    let subject_key = caller.subject_key();
    let mut snapshot = QuotaSnapshot::default();

    let mut rows = conn
        .query(
            "SELECT period_type, filter_count, refine_count
             FROM usage_quotas
             WHERE subject_key = ?1
               AND ((period_type = 'daily' AND period_key = ?2)
                 OR (period_type = 'monthly' AND period_key = ?3));",
            params![
                subject_key,
                period.daily_key.clone(),
                period.monthly_key.clone()
            ],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    while let Some(row) = rows.next().await.map_err(|_| ApiError::db_unavailable())? {
        let period_type: String = row.get(0).map_err(|_| ApiError::db_unavailable())?;
        let filter_count: i64 = row.get(1).map_err(|_| ApiError::db_unavailable())?;
        let refine_count: i64 = row.get(2).map_err(|_| ApiError::db_unavailable())?;

        let filter_u32 = u32::try_from(filter_count.max(0)).unwrap_or(u32::MAX);
        let refine_u32 = u32::try_from(refine_count.max(0)).unwrap_or(u32::MAX);
        match period_type.as_str() {
            "daily" => {
                snapshot.daily_filter = filter_u32;
                snapshot.daily_refine = refine_u32;
            }
            "monthly" => {
                snapshot.monthly_filter = filter_u32;
                snapshot.monthly_refine = refine_u32;
            }
            _ => {}
        }
    }
    drop(rows);

    if let Caller::Guest { ip_hash, .. } = caller {
        let mut ip_rows = conn
            .query(
                "SELECT request_count
                 FROM guest_ip_buckets
                 WHERE ip_hash = ?1 AND period_key = ?2
                 LIMIT 1;",
                params![ip_hash.clone(), period.daily_key.clone()],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;

        if let Some(row) = ip_rows
            .next()
            .await
            .map_err(|_| ApiError::db_unavailable())?
        {
            let count: i64 = row.get(0).map_err(|_| ApiError::db_unavailable())?;
            snapshot.guest_ip_count = u32::try_from(count.max(0)).unwrap_or(u32::MAX);
        }
    }

    Ok(snapshot)
}

/// Decide execution mode or return pre-stream `429 QUOTA_EXCEEDED` for `POST /v1/tobari/filter`.
pub fn evaluate_filter_plan(
    caller: &Caller,
    snapshot: &QuotaSnapshot,
) -> Result<FilterExecutionPlan, ApiError> {
    match caller {
        Caller::Guest { .. } => {
            if snapshot.daily_filter >= FREE_DAILY_LIMIT {
                return Err(ApiError::quota_exceeded(
                    "本日の無料濾過回数（3回）に達しました。明日0時に回数が戻ります。",
                ));
            }
            if snapshot.guest_ip_count >= GUEST_IP_DAILY_LIMIT {
                return Err(ApiError::quota_exceeded(
                    "同一ネットワークからの本日の無料利用上限に達しました。無料アカウント登録または時間をおいてお試しください。",
                ));
            }
            Ok(FilterExecutionPlan::CombinedFlashLite {
                fair_use_active: false,
            })
        }
        Caller::User(user) => match user.plan_tier {
            PlanTier::Free => {
                if snapshot.daily_filter >= FREE_DAILY_LIMIT {
                    return Err(ApiError::quota_exceeded(
                        "本日の無料濾過回数（3回）に達しました。明日0時に回数が戻ります。",
                    ));
                }
                if user.trial_hydrogen_remaining > 0 {
                    Ok(FilterExecutionPlan::ParallelTwoStage {
                        consume_trial_hydrogen: true,
                    })
                } else {
                    Ok(FilterExecutionPlan::CombinedFlashLite {
                        fair_use_active: false,
                    })
                }
            }
            PlanTier::Plus => {
                if snapshot.is_fair_use_active_for_plus() {
                    Ok(FilterExecutionPlan::CombinedFlashLite {
                        fair_use_active: true,
                    })
                } else {
                    Ok(FilterExecutionPlan::ParallelTwoStage {
                        consume_trial_hydrogen: false,
                    })
                }
            }
        },
    }
}

/// Decide execution mode or return `403 PLAN_REQUIRED` for `POST /v1/tobari/refine`.
pub fn evaluate_refine_plan(
    user: &AuthenticatedUser,
    snapshot: &QuotaSnapshot,
) -> Result<RefineExecutionPlan, ApiError> {
    match user.plan_tier {
        PlanTier::Free => {
            if user.trial_refine_remaining == 0 {
                return Err(ApiError::plan_required(
                    "トーン微調整は有料プラン（帳・極）限定機能です。",
                ));
            }
            Ok(RefineExecutionPlan::HydrogenWithFallback {
                consume_trial_refine: true,
            })
        }
        PlanTier::Plus => {
            if snapshot.is_fair_use_active_for_plus() {
                Ok(RefineExecutionPlan::DirectFlashLite)
            } else {
                Ok(RefineExecutionPlan::HydrogenWithFallback {
                    consume_trial_refine: false,
                })
            }
        }
    }
}

/// Compute remaining daily filter count for `QuotaResponse` and `SseMetaEvent`.
pub fn remaining_today_for_caller(caller: &Caller, snapshot: &QuotaSnapshot) -> Option<u32> {
    match caller {
        Caller::Guest { .. } => {
            let device_rem = FREE_DAILY_LIMIT.saturating_sub(snapshot.daily_filter);
            let ip_rem = GUEST_IP_DAILY_LIMIT.saturating_sub(snapshot.guest_ip_count);
            Some(device_rem.min(ip_rem))
        }
        Caller::User(user) => match user.plan_tier {
            PlanTier::Free => Some(FREE_DAILY_LIMIT.saturating_sub(snapshot.daily_filter)),
            PlanTier::Plus => None,
        },
    }
}

/// Build `GET /v1/tobari/quota` response DTO matching `openapi.yaml`.
pub fn build_quota_response(
    caller: &Caller,
    snapshot: &QuotaSnapshot,
    period: &JstPeriod,
) -> QuotaResponse {
    match caller {
        Caller::Guest { .. } => QuotaResponse {
            tier: CallerTier::Guest,
            daily_limit: Some(FREE_DAILY_LIMIT),
            used_today: snapshot.daily_filter,
            remaining_today: remaining_today_for_caller(caller, snapshot),
            trial_hydrogen_remaining: 0,
            trial_refine_remaining: 0,
            fair_use_active: false,
            reset_at: period.reset_at_utc.clone(),
        },
        Caller::User(user) => QuotaResponse {
            tier: caller.tier(),
            daily_limit: match user.plan_tier {
                PlanTier::Free => Some(FREE_DAILY_LIMIT),
                PlanTier::Plus => None,
            },
            used_today: snapshot.daily_filter,
            remaining_today: remaining_today_for_caller(caller, snapshot),
            trial_hydrogen_remaining: user.trial_hydrogen_remaining,
            trial_refine_remaining: user.trial_refine_remaining,
            fair_use_active: user.plan_tier == PlanTier::Plus
                && snapshot.is_fair_use_active_for_plus(),
            reset_at: period.reset_at_utc.clone(),
        },
    }
}

/// Persist quota consumption ONLY after upstream AI generation succeeded.
pub async fn record_filter_success(
    db: &DbPool,
    caller: &Caller,
    period: &JstPeriod,
    decrement_trial_hydrogen: bool,
) -> Result<(), ApiError> {
    let conn = db.connect().await.map_err(|_| ApiError::db_unavailable())?;
    let subject_key = caller.subject_key();

    upsert_usage_quota(&conn, &subject_key, "daily", &period.daily_key, 1, 0).await?;
    upsert_usage_quota(&conn, &subject_key, "monthly", &period.monthly_key, 1, 0).await?;

    match caller {
        Caller::Guest { ip_hash, .. } => {
            conn.execute(
                "INSERT INTO guest_ip_buckets (ip_hash, period_key, request_count, updated_at)
                 VALUES (?1, ?2, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 ON CONFLICT(ip_hash, period_key) DO UPDATE SET
                     request_count = request_count + 1,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');",
                params![ip_hash.clone(), period.daily_key.clone()],
            )
            .await
            .map_err(|_| ApiError::db_unavailable())?;
        }
        Caller::User(user) => {
            if decrement_trial_hydrogen {
                conn.execute(
                    "UPDATE users
                     SET trial_hydrogen_remaining = trial_hydrogen_remaining - 1,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                     WHERE id = ?1 AND trial_hydrogen_remaining > 0;",
                    [user.id.clone()],
                )
                .await
                .map_err(|_| ApiError::db_unavailable())?;
            }
        }
    }

    Ok(())
}

/// Persist refine usage and optional free-trial decrement ONLY after upstream AI success.
pub async fn record_refine_success(
    db: &DbPool,
    user_id: &str,
    period: &JstPeriod,
    decrement_trial_refine: bool,
) -> Result<(), ApiError> {
    let conn = db.connect().await.map_err(|_| ApiError::db_unavailable())?;
    let subject_key = format!("user:{user_id}");

    upsert_usage_quota(&conn, &subject_key, "daily", &period.daily_key, 0, 1).await?;
    upsert_usage_quota(&conn, &subject_key, "monthly", &period.monthly_key, 0, 1).await?;

    if decrement_trial_refine {
        conn.execute(
            "UPDATE users
             SET trial_refine_remaining = trial_refine_remaining - 1,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?1 AND trial_refine_remaining > 0;",
            [user_id],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;
    }

    Ok(())
}

async fn upsert_usage_quota(
    conn: &libsql::Connection,
    subject_key: &str,
    period_type: &str,
    period_key: &str,
    filter_delta: i64,
    refine_delta: i64,
) -> Result<(), ApiError> {
    conn.execute(
        "INSERT INTO usage_quotas (subject_key, period_type, period_key, filter_count, refine_count, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         ON CONFLICT(subject_key, period_type, period_key) DO UPDATE SET
             filter_count = filter_count + ?4,
             refine_count = refine_count + ?5,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');",
        params![
            subject_key.to_owned(),
            period_type.to_owned(),
            period_key.to_owned(),
            filter_delta,
            refine_delta
        ],
    )
    .await
    .map_err(|_| ApiError::db_unavailable())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guest_ip_hash_rotates_daily_and_normalizes_case() {
        let secret = b"test-secret-for-daily-salted-ip-hash";
        let h1 = hash_guest_ip(secret, "2026-11-24", "2001:DB8::1");
        let h2 = hash_guest_ip(secret, "2026-11-24", " 2001:db8::1 ");
        let h3 = hash_guest_ip(secret, "2026-11-25", "2001:db8::1");

        assert_eq!(h1.len(), 64);
        assert_eq!(h1, h2);
        assert_ne!(h1, h3);
        assert!(!h1.contains("2001"));
    }

    #[test]
    fn fair_use_triggers_at_daily_50_or_monthly_500() {
        let plus_caller = Caller::User(AuthenticatedUser {
            id: "u_plus".to_owned(),
            auth_provider: "email".to_owned(),
            display_name: None,
            plan_tier: PlanTier::Plus,
            trial_hydrogen_remaining: 0,
            trial_refine_remaining: 0,
        });

        let under = QuotaSnapshot {
            daily_filter: 30,
            daily_refine: 19,
            monthly_filter: 400,
            monthly_refine: 99,
            guest_ip_count: 0,
        };
        assert_eq!(
            evaluate_filter_plan(&plus_caller, &under).expect("under limit"),
            FilterExecutionPlan::ParallelTwoStage {
                consume_trial_hydrogen: false
            }
        );

        let daily_hit = QuotaSnapshot {
            daily_filter: 30,
            daily_refine: 20,
            ..under
        };
        assert_eq!(
            evaluate_filter_plan(&plus_caller, &daily_hit).expect("daily fair use"),
            FilterExecutionPlan::CombinedFlashLite {
                fair_use_active: true
            }
        );

        let monthly_hit = QuotaSnapshot {
            daily_filter: 1,
            daily_refine: 0,
            monthly_filter: 450,
            monthly_refine: 50,
            guest_ip_count: 0,
        };
        assert_eq!(
            evaluate_filter_plan(&plus_caller, &monthly_hit).expect("monthly fair use"),
            FilterExecutionPlan::CombinedFlashLite {
                fair_use_active: true
            }
        );
    }
}
