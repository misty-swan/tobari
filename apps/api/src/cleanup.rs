use serde::Serialize;

use crate::{
    clock::{JstPeriod, format_utc_iso8601},
    db::DbPool,
    error::ApiError,
};

/// Retain revoked refresh tokens for 24h to preserve reuse-detection visibility before purging.
pub const REVOKED_REFRESH_TOKEN_RETENTION_SECS: i64 = 86_400;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CleanupReport {
    pub deleted_guest_ip_buckets: u64,
    pub deleted_auth_challenges: u64,
    pub deleted_refresh_tokens: u64,
}

/// Physically delete expired `auth_challenges`, expired/stale-revoked `refresh_tokens`,
/// and prior-day `guest_ip_buckets` rows.
pub async fn run_periodic_cleanup(
    db: &DbPool,
    now_unix_secs: i64,
) -> Result<CleanupReport, ApiError> {
    let period = JstPeriod::from_unix_secs(now_unix_secs);
    let now_iso = format_utc_iso8601(now_unix_secs);
    let revoked_cutoff_iso =
        format_utc_iso8601(now_unix_secs.saturating_sub(REVOKED_REFRESH_TOKEN_RETENTION_SECS));

    let conn = db.connect().await.map_err(|_| ApiError::db_unavailable())?;
    let tx = conn
        .transaction_with_behavior(libsql::TransactionBehavior::Immediate)
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let deleted_guest_ip_buckets = tx
        .execute(
            "DELETE FROM guest_ip_buckets WHERE period_key < ?1;",
            [period.daily_key],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let deleted_auth_challenges = tx
        .execute(
            "DELETE FROM auth_challenges WHERE expires_at <= ?1 OR consumed_at IS NOT NULL;",
            [now_iso.clone()],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    let deleted_refresh_tokens = tx
        .execute(
            "DELETE FROM refresh_tokens
             WHERE expires_at <= ?1
                OR (revoked_at IS NOT NULL AND revoked_at <= ?2);",
            [now_iso, revoked_cutoff_iso],
        )
        .await
        .map_err(|_| ApiError::db_unavailable())?;

    tx.commit().await.map_err(|_| ApiError::db_unavailable())?;

    Ok(CleanupReport {
        deleted_guest_ip_buckets,
        deleted_auth_challenges,
        deleted_refresh_tokens,
    })
}
