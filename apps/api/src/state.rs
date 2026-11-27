use std::sync::Arc;

use crate::{
    billing::StripeClient,
    clock::{Clock, SystemClock},
    config::AppConfig,
    db::DbPool,
    llm::{
        LlmProvider,
        gemini::{GeminiFlashLiteClient, GeminiHydrogenClient},
    },
    mailer::{EmailSender, NoopDevEmailSender, ResendEmailSender},
    oauth::OidcClient,
    quota::InFlightQuotaTracker,
    rate_limit::BurstRateLimiter,
};

const MAGIC_LINK_EMAIL_LIMIT: usize = 5;
const MAGIC_LINK_EMAIL_WINDOW_SECS: i64 = 600;

/// Shared application state injected into Axum route handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: DbPool,
    pub config: Arc<AppConfig>,
    pub flash_lite: Arc<dyn LlmProvider>,
    pub hydrogen: Arc<dyn LlmProvider>,
    pub burst_limiter: Arc<BurstRateLimiter>,
    pub magic_link_email_limiter: Arc<BurstRateLimiter>,
    pub inflight_quota: Arc<InFlightQuotaTracker>,
    pub clock: Arc<dyn Clock>,
    pub oauth: Arc<OidcClient>,
    pub mailer: Arc<dyn EmailSender>,
    pub stripe: Arc<StripeClient>,
}

impl AppState {
    pub fn new(db: DbPool, config: Arc<AppConfig>) -> Self {
        let flash_lite: Arc<dyn LlmProvider> =
            Arc::new(GeminiFlashLiteClient::from_config(&config));
        let hydrogen: Arc<dyn LlmProvider> = Arc::new(GeminiHydrogenClient::from_config(&config));
        let burst_limiter = Arc::new(BurstRateLimiter::new(config.burst_limit_per_minute));
        let magic_link_email_limiter = Arc::new(BurstRateLimiter::with_window(
            MAGIC_LINK_EMAIL_LIMIT,
            MAGIC_LINK_EMAIL_WINDOW_SECS,
        ));
        let inflight_quota = Arc::new(InFlightQuotaTracker::new());
        let clock: Arc<dyn Clock> = Arc::new(SystemClock);
        let oauth = Arc::new(OidcClient::new());
        let mailer: Arc<dyn EmailSender> = match ResendEmailSender::from_config(&config) {
            Some(sender) => Arc::new(sender),
            None => Arc::new(NoopDevEmailSender),
        };
        let stripe = Arc::new(StripeClient::new());
        Self {
            db,
            config,
            flash_lite,
            hydrogen,
            burst_limiter,
            magic_link_email_limiter,
            inflight_quota,
            clock,
            oauth,
            mailer,
            stripe,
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
        let magic_link_email_limiter = Arc::new(BurstRateLimiter::with_window(
            MAGIC_LINK_EMAIL_LIMIT,
            MAGIC_LINK_EMAIL_WINDOW_SECS,
        ));
        let inflight_quota = Arc::new(InFlightQuotaTracker::new());
        let oauth = Arc::new(OidcClient::new());
        let mailer: Arc<dyn EmailSender> = match ResendEmailSender::from_config(&config) {
            Some(sender) => Arc::new(sender),
            None => Arc::new(NoopDevEmailSender),
        };
        let stripe = Arc::new(StripeClient::new());
        Self {
            db,
            config,
            flash_lite,
            hydrogen,
            burst_limiter,
            magic_link_email_limiter,
            inflight_quota,
            clock,
            oauth,
            mailer,
            stripe,
        }
    }

    /// Override the email sender (useful for deterministic Magic Link tests).
    pub fn with_mailer(mut self, mailer: Arc<dyn EmailSender>) -> Self {
        self.mailer = mailer;
        self
    }
}
