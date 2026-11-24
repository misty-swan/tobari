use std::sync::Arc;

use crate::{config::AppConfig, db::DbPool};

/// Shared application state injected into Axum route handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: DbPool,
    pub config: Arc<AppConfig>,
}

impl AppState {
    pub fn new(db: DbPool, config: Arc<AppConfig>) -> Self {
        Self { db, config }
    }
}
