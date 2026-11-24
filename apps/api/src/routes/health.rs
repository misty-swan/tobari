use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};

use crate::{error::ApiError, state::AppState};

/// Health check response payload matching `openapi.yaml` (`HealthResponse`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub db: &'static str,
}

/// `GET /healthz` handler verifying process liveness and Turso/SQLite connectivity.
pub async fn healthz(State(state): State<AppState>) -> Result<Json<HealthResponse>, ApiError> {
    if let Err(_err) = state.db.health_check().await {
        tracing::warn!(event = "healthz_db_unavailable");
        return Err(ApiError::db_unavailable());
    }

    Ok(Json(HealthResponse {
        status: "ok",
        db: "ok",
    }))
}
