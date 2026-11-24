use std::sync::Arc;

use crate::{
    clock::{Clock, SystemClock},
    config::AppConfig,
    db::DbPool,
    llm::{
        LlmProvider,
        gemini::{GeminiFlashLiteClient, GeminiHydrogenClient},
    },
    rate_limit::BurstRateLimiter,
};

/// Shared application state injected into Axum route handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: DbPool,
    pub config: Arc<AppConfig>,
    pub flash_lite: Arc<dyn LlmProvider>,
    pub hydrogen: Arc<dyn LlmProvider>,
    pub burst_limiter: Arc<BurstRateLimiter>,
    pub clock: Arc<dyn Clock>,
}

impl AppState {
    pub fn new(db: DbPool, config: Arc<AppConfig>) -> Self {
        let flash_lite: Arc<dyn LlmProvider> =
            Arc::new(GeminiFlashLiteClient::from_config(&config));
        let hydrogen: Arc<dyn LlmProvider> = Arc::new(GeminiHydrogenClient::from_config(&config));
        let burst_limiter = Arc::new(BurstRateLimiter::new(config.burst_limit_per_minute));
        let clock: Arc<dyn Clock> = Arc::new(SystemClock);
        Self {
            db,
            config,
            flash_lite,
            hydrogen,
            burst_limiter,
            clock,
        }
    }

    /// Construct [`AppState`] with a custom deterministic [`Clock`] (e.g. for JST rollover tests).
    pub fn with_clock(db: DbPool, config: Arc<AppConfig>, clock: Arc<dyn Clock>) -> Self {
        let mut state = Self::new(db, config);
        state.clock = clock;
        state
    }

    /// Construct [`AppState`] with custom [`LlmProvider`] implementations and [`Clock`].
    pub fn with_providers(
        db: DbPool,
        config: Arc<AppConfig>,
        flash_lite: Arc<dyn LlmProvider>,
        hydrogen: Arc<dyn LlmProvider>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        let burst_limiter = Arc::new(BurstRateLimiter::new(config.burst_limit_per_minute));
        Self {
            db,
            config,
            flash_lite,
            hydrogen,
            burst_limiter,
            clock,
        }
    }
}
