use std::{
    collections::HashMap,
    fmt::Write as _,
    sync::{Arc, Mutex},
};

use hmac::{Hmac, KeyInit, Mac};
use libsql::params;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::{
    auth::{AuthenticatedUser, Caller, CallerTier, PlanTier, load_user_by_id},
    clock::JstPeriod,
    db::DbPool,
    error::ApiError,
};

type HmacSha256 = Hmac<Sha256>;

pub const FREE_DAILY_LIMIT: u32 = 3;
pub const GUEST_IP_DAILY_LIMIT: u32 = 15;
pub const FAIR_USE_DAILY_LIMIT: u32 = 50;
pub const FAIR_USE_MONTHLY_LIMIT: u32 = 500;
pub const MAX_CONCURRENT_AI_PER_SUBJECT: u32 = 3;

const MAX_INFLIGHT_EPOCHS: usize = 16_384;

#[derive(Default)]
struct InFlightCounts {
    subject_inflight: HashMap<String, u32>,
    subject_filter_inflight: HashMap<String, u32>,
    subject_refine_inflight: HashMap<String, u32>,
    guest_ip_inflight: HashMap<String, u32>,
    trial_hydrogen_inflight: HashMap<String, u32>,
    trial_refine_inflight: HashMap<String, u32>,
    commit_epochs: HashMap<String, u64>,
}

/// In-flight quota & trial reservation tracker preventing concurrent TOCTOU bypasses.
#[derive(Default)]
pub struct InFlightQuotaTracker {
    inner: Mutex<InFlightCounts>,
}

/// RAII reservation released automatically on error/abort or committed after DB persistence.
pub struct QuotaReservationGuard {
    tracker: Arc<InFlightQuotaTracker>,
    subject_key: String,
    guest_ip_hash: Option<String>,
    trial_hydrogen_user_id: Option<String>,
    trial_refine_user_id: Option<String>,
    is_filter: bool,
    released: bool,
}

impl QuotaReservationGuard {
    /// Release the in-flight reservation after quota consumption has been persisted to DB.
    pub fn commit_and_release(mut self) {
        self.release_inner(true);
        self.released = true;
    }

    fn release_inner(&self, bump_epoch: bool) {
        let mut guard = self
            .tracker
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        decrement_map(&mut guard.subject_inflight, &self.subject_key);
        if self.is_filter {
            decrement_map(&mut guard.subject_filter_inflight, &self.subject_key);
        } else {
            decrement_map(&mut guard.subject_refine_inflight, &self.subject_key);
        }
        if let Some(ip_hash) = &self.guest_ip_hash {
            decrement_map(&mut guard.guest_ip_inflight, ip_hash);
        }
        if let Some(uid) = &self.trial_hydrogen_user_id {
            decrement_map(&mut guard.trial_hydrogen_inflight, uid);
        }
        if let Some(uid) = &self.trial_refine_user_id {
            decrement_map(&mut guard.trial_refine_inflight, uid);
        }

        if bump_epoch {
            if guard.commit_epochs.len() > MAX_INFLIGHT_EPOCHS {
                guard.commit_epochs.clear();
            }
            *guard
                .commit_epochs
                .entry(self.subject_key.clone())
                .or_insert(0) += 1;
            if let Some(ip_hash) = &self.guest_ip_hash {
                *guard
                    .commit_epochs
                    .entry(format!("ip:{ip_hash}"))
                    .or_insert(0) += 1;
            }
        }
    }
}

impl Drop for QuotaReservationGuard {
    fn drop(&mut self) {
        if !self.released {
            self.release_inner(false);
            self.released = true;
        }
    }
}

pub enum FilterReservationAttempt {
    Reserved(FilterExecutionPlan, QuotaReservationGuard),
    RetrySnapshot,
}

pub enum RefineReservationAttempt {
    Reserved(RefineExecutionPlan, QuotaReservationGuard),
    RetrySnapshot,
}

impl InFlightQuotaTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot_epoch(&self, caller: &Caller) -> (u64, u64) {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let subject_epoch = guard
            .commit_epochs
            .get(&caller.subject_key())
            .copied()
            .unwrap_or(0);
        let ip_epoch = match caller {
            Caller::Guest { ip_hash, .. } => guard
                .commit_epochs
                .get(&format!("ip:{ip_hash}"))
                .copied()
                .unwrap_or(0),
            Caller::User(_) => 0,
        };
        (subject_epoch, ip_epoch)
    }

    pub fn try_reserve_filter_with_epoch(
        self: &Arc<Self>,
        caller: &Caller,
        snapshot: &QuotaSnapshot,
        expected_epoch: (u64, u64),
    ) -> Result<FilterReservationAttempt, ApiError> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let subject_key = caller.subject_key();
        let current_subject_epoch = guard.commit_epochs.get(&subject_key).copied().unwrap_or(0);
        let current_ip_epoch = match caller {
            Caller::Guest { ip_hash, .. } => guard
                .commit_epochs
                .get(&format!("ip:{ip_hash}"))
                .copied()
                .unwrap_or(0),
            Caller::User(_) => 0,
        };
        if (current_subject_epoch, current_ip_epoch) != expected_epoch {
            return Ok(FilterReservationAttempt::RetrySnapshot);
        }

        let subj_inflight = guard
            .subject_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);
        if subj_inflight >= MAX_CONCURRENT_AI_PER_SUBJECT {
            return Err(ApiError::rate_limited(
                "同時に実行できる処理数の上限に達しました。完了後にお試しください。",
            ));
        }

        let filter_inflight = guard
            .subject_filter_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);
        let refine_inflight = guard
            .subject_refine_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);
        let ip_inflight = match caller {
            Caller::Guest { ip_hash, .. } => {
                guard.guest_ip_inflight.get(ip_hash).copied().unwrap_or(0)
            }
            Caller::User(_) => 0,
        };

        let effective_snapshot = QuotaSnapshot {
            daily_filter: snapshot.daily_filter.saturating_add(filter_inflight),
            daily_refine: snapshot.daily_refine.saturating_add(refine_inflight),
            monthly_filter: snapshot.monthly_filter.saturating_add(filter_inflight),
            monthly_refine: snapshot.monthly_refine.saturating_add(refine_inflight),
            guest_ip_count: snapshot.guest_ip_count.saturating_add(ip_inflight),
        };

        let effective_caller = match caller {
            Caller::Guest { .. } => caller.clone(),
            Caller::User(user) => {
                let h_inflight = guard
                    .trial_hydrogen_inflight
                    .get(&user.id)
                    .copied()
                    .unwrap_or(0);
                let mut adjusted = user.clone();
                adjusted.trial_hydrogen_remaining =
                    adjusted.trial_hydrogen_remaining.saturating_sub(h_inflight);
                Caller::User(adjusted)
            }
        };

        let plan = evaluate_filter_plan(&effective_caller, &effective_snapshot)?;

        *guard
            .subject_inflight
            .entry(subject_key.clone())
            .or_insert(0) += 1;
        *guard
            .subject_filter_inflight
            .entry(subject_key.clone())
            .or_insert(0) += 1;

        let guest_ip_hash = match caller {
            Caller::Guest { ip_hash, .. } => {
                *guard.guest_ip_inflight.entry(ip_hash.clone()).or_insert(0) += 1;
                Some(ip_hash.clone())
            }
            Caller::User(_) => None,
        };

        let trial_hydrogen_user_id = match (caller, plan) {
            (
                Caller::User(user),
                FilterExecutionPlan::ParallelTwoStage {
                    consume_trial_hydrogen: true,
                },
            ) => {
                *guard
                    .trial_hydrogen_inflight
                    .entry(user.id.clone())
                    .or_insert(0) += 1;
                Some(user.id.clone())
            }
            _ => None,
        };

        Ok(FilterReservationAttempt::Reserved(
            plan,
            QuotaReservationGuard {
                tracker: Arc::clone(self),
                subject_key,
                guest_ip_hash,
                trial_hydrogen_user_id,
                trial_refine_user_id: None,
                is_filter: true,
                released: false,
            },
        ))
    }

    pub fn try_reserve_refine_with_epoch(
        self: &Arc<Self>,
        user: &AuthenticatedUser,
        snapshot: &QuotaSnapshot,
        expected_subject_epoch: u64,
    ) -> Result<RefineReservationAttempt, ApiError> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let subject_key = format!("user:{}", user.id);
        let current_epoch = guard.commit_epochs.get(&subject_key).copied().unwrap_or(0);
        if current_epoch != expected_subject_epoch {
            return Ok(RefineReservationAttempt::RetrySnapshot);
        }

        let subj_inflight = guard
            .subject_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);
        if subj_inflight >= MAX_CONCURRENT_AI_PER_SUBJECT {
            return Err(ApiError::rate_limited(
                "同時に実行できる処理数の上限に達しました。完了後にお試しください。",
            ));
        }

        let filter_inflight = guard
            .subject_filter_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);
        let refine_inflight = guard
            .subject_refine_inflight
            .get(&subject_key)
            .copied()
            .unwrap_or(0);

        let effective_snapshot = QuotaSnapshot {
            daily_filter: snapshot.daily_filter.saturating_add(filter_inflight),
            daily_refine: snapshot.daily_refine.saturating_add(refine_inflight),
            monthly_filter: snapshot.monthly_filter.saturating_add(filter_inflight),
            monthly_refine: snapshot.monthly_refine.saturating_add(refine_inflight),
            guest_ip_count: snapshot.guest_ip_count,
        };

        let r_inflight = guard
            .trial_refine_inflight
            .get(&user.id)
            .copied()
            .unwrap_or(0);
        let mut adjusted_user = user.clone();
        adjusted_user.trial_refine_remaining = adjusted_user
            .trial_refine_remaining
            .saturating_sub(r_inflight);

        let plan = evaluate_refine_plan(&adjusted_user, &effective_snapshot)?;

        *guard
            .subject_inflight
            .entry(subject_key.clone())
            .or_insert(0) += 1;
        *guard
            .subject_refine_inflight
            .entry(subject_key.clone())
            .or_insert(0) += 1;

        let trial_refine_user_id = match plan {
            RefineExecutionPlan::HydrogenWithFallback {
                consume_trial_refine: true,
            } => {
                *guard
                    .trial_refine_inflight
                    .entry(user.id.clone())
                    .or_insert(0) += 1;
                Some(user.id.clone())
            }
            _ => None,
        };

        Ok(RefineReservationAttempt::Reserved(
            plan,
            QuotaReservationGuard {
                tracker: Arc::clone(self),
                subject_key,
                guest_ip_hash: None,
                trial_hydrogen_user_id: None,
                trial_refine_user_id,
                is_filter: false,
                released: false,
            },
        ))
    }
}

fn decrement_map(map: &mut HashMap<String, u32>, key: &str) {
    if let Some(count) = map.get_mut(key) {
        if *count <= 1 {
            map.remove(key);
        } else {
            *count -= 1;
        }
    }
}

/// Atomically load the latest quota/user state and reserve an in-flight filter slot.
pub async fn reserve_filter_slot(
    db: &DbPool,
    tracker: &Arc<InFlightQuotaTracker>,
    caller: &mut Caller,
    period: &JstPeriod,
) -> Result<(QuotaSnapshot, FilterExecutionPlan, QuotaReservationGuard), ApiError> {
    for _ in 0..4 {
        let epoch = tracker.snapshot_epoch(caller);
        if let Caller::User(user) = caller {
            *user = load_user_by_id(db, &user.id).await?;
        }
        let snapshot = load_quota_snapshot(db, caller, period).await?;
        match tracker.try_reserve_filter_with_epoch(caller, &snapshot, epoch)? {
            FilterReservationAttempt::Reserved(plan, guard) => {
                return Ok((snapshot, plan, guard));
            }
            FilterReservationAttempt::RetrySnapshot => continue,
        }
    }

    Err(ApiError::rate_limited(
        "リクエストが集中しています。少し時間をおいてからお試しください。",
    ))
}

/// Atomically load the latest quota/user state and reserve an in-flight refine slot.
pub async fn reserve_refine_slot(
    db: &DbPool,
    tracker: &Arc<InFlightQuotaTracker>,
    user: &mut AuthenticatedUser,
    period: &JstPeriod,
) -> Result<(RefineExecutionPlan, QuotaReservationGuard), ApiError> {
    for _ in 0..4 {
        let caller = Caller::User(user.clone());
        let (subject_epoch, _) = tracker.snapshot_epoch(&caller);
        *user = load_user_by_id(db, &user.id).await?;
        let refreshed_caller = Caller::User(user.clone());
        let snapshot = load_quota_snapshot(db, &refreshed_caller, period).await?;
        match tracker.try_reserve_refine_with_epoch(user, &snapshot, subject_epoch)? {
            RefineReservationAttempt::Reserved(plan, guard) => return Ok((plan, guard)),
            RefineReservationAttempt::RetrySnapshot => continue,
        }
    }

    Err(ApiError::rate_limited(
        "リクエストが集中しています。少し時間をおいてからお試しください。",
    ))
}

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
