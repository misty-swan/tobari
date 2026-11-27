use std::fmt;

use zeroize::Zeroizing;

const DEFAULT_HOST: &str = "0.0.0.0";
const DEFAULT_PORT: u16 = 8080;
const DEFAULT_DATABASE_URL: &str = ":memory:";
const DEFAULT_CORS_ORIGINS: [&str; 2] = ["http://localhost:5173", "http://127.0.0.1:5173"];
const CAPACITOR_CORS_ORIGINS: [&str; 2] = ["capacitor://localhost", "https://localhost"];

pub const DEFAULT_GEMINI_API_BASE_URL: &str = "https://generativelanguage.googleapis.com";
pub const DEFAULT_GEMINI_FILTER_MODEL: &str = "gemini-3.5-flash-lite";
pub const DEFAULT_GEMINI_PREMIUM_MODEL: &str = "gemini-4-hydrogen";
pub const DEFAULT_STAGE2_TIMEOUT_MS: u64 = 12_000;
pub const DEFAULT_SSE_KEEP_ALIVE_SECS: u64 = 15;
pub const DEFAULT_BURST_LIMIT_PER_MINUTE: usize = 10;
pub const DEFAULT_TRUSTED_PROXY_HOPS: usize = 1;
pub const DEFAULT_ACCESS_TOKEN_TTL_SECS: u64 = 900;
pub const DEFAULT_REFRESH_TOKEN_TTL_SECS: u64 = 2_592_000;
pub const DEFAULT_MAGIC_LINK_TTL_SECS: u64 = 900;
pub const DEFAULT_APP_PUBLIC_URL: &str = "http://localhost:5173";
pub const DEFAULT_APPLE_JWKS_URL: &str = "https://appleid.apple.com/auth/keys";
pub const DEFAULT_APPLE_TOKEN_URL: &str = "https://appleid.apple.com/auth/token";
pub const DEFAULT_APPLE_REVOKE_URL: &str = "https://appleid.apple.com/auth/revoke";
pub const DEFAULT_GOOGLE_JWKS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";
pub const DEFAULT_RESEND_API_BASE_URL: &str = "https://api.resend.com";
pub const DEFAULT_MAGIC_LINK_FROM_EMAIL: &str = "帳 - tobari <noreply@tobari.app>";
pub const DEFAULT_STRIPE_API_BASE_URL: &str = "https://api.stripe.com";
pub const DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECS: u64 = 300;

const DEV_DEFAULT_JWT_SECRET: &str = "tobari-dev-only-jwt-secret-replace-in-prod-32b";
const DEV_DEFAULT_IP_HASH_SECRET: &str = "tobari-dev-only-ip-hash-secret-replace-in-prod";

/// Deployment environment controlling strict security and Paid Tier enforcement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppEnv {
    Development,
    Staging,
    Production,
}

impl AppEnv {
    pub fn is_production_like(self) -> bool {
        matches!(self, Self::Staging | Self::Production)
    }

    fn parse(raw: &str) -> Result<Self, ConfigError> {
        match raw.to_ascii_lowercase().as_str() {
            "development" | "dev" => Ok(Self::Development),
            "staging" | "stage" => Ok(Self::Staging),
            "production" | "prod" => Ok(Self::Production),
            _ => Err(ConfigError::InvalidEnv {
                value: raw.to_owned(),
            }),
        }
    }
}

/// Errors returned while loading or validating [`AppConfig`].
#[derive(Debug, PartialEq, Eq)]
pub enum ConfigError {
    InvalidEnv {
        value: String,
    },
    InvalidPort {
        value: String,
    },
    InvalidBool {
        key: &'static str,
        value: String,
    },
    InvalidPositiveInt {
        key: &'static str,
        value: String,
    },
    InvalidNonNegativeInt {
        key: &'static str,
        value: String,
    },
    InvalidUrl {
        key: &'static str,
        message: &'static str,
    },
    InvalidModelId {
        key: &'static str,
        value: String,
    },
    PaidTierRequired,
    MissingSecret {
        key: &'static str,
    },
    WeakSecret {
        key: &'static str,
    },
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidEnv { value } => write!(f, "invalid APP_ENV value: '{value}'"),
            Self::InvalidPort { value } => write!(f, "invalid PORT value: '{value}'"),
            Self::InvalidBool { key, value } => {
                write!(f, "invalid boolean value for {key}: '{value}'")
            }
            Self::InvalidPositiveInt { key, value } => {
                write!(f, "invalid positive integer value for {key}: '{value}'")
            }
            Self::InvalidNonNegativeInt { key, value } => {
                write!(f, "invalid non-negative integer value for {key}: '{value}'")
            }
            Self::InvalidUrl { key, message } => write!(f, "invalid {key}: {message}"),
            Self::InvalidModelId { key, value } => write!(f, "invalid {key}: '{value}'"),
            Self::PaidTierRequired => write!(
                f,
                "GEMINI_PAID_TIER=true is required in staging and production environments to ensure zero-retention opt-out"
            ),
            Self::MissingSecret { key } => {
                write!(
                    f,
                    "{key} must be configured in staging and production environments"
                )
            }
            Self::WeakSecret { key } => {
                write!(
                    f,
                    "{key} must be at least 32 bytes and not a dev/placeholder value"
                )
            }
        }
    }
}

impl std::error::Error for ConfigError {}

/// Runtime configuration for the tobari API server.
#[derive(Clone, PartialEq, Eq)]
pub struct AppConfig {
    pub app_env: AppEnv,
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub database_auth_token: Option<Zeroizing<String>>,
    pub cors_allowed_origins: Vec<String>,
    pub auto_migrate: bool,
    pub gemini_api_key: Option<Zeroizing<String>>,
    pub gemini_paid_tier: bool,
    pub gemini_api_base_url: String,
    pub gemini_filter_model: String,
    pub gemini_premium_model: String,
    pub gemini_verify_models_on_startup: bool,
    pub jwt_secret: Zeroizing<String>,
    pub ip_hash_secret: Zeroizing<String>,
    pub stage2_timeout_ms: u64,
    pub sse_keep_alive_secs: u64,
    pub burst_limit_per_minute: usize,
    pub trusted_proxy_hops: usize,
    pub access_token_ttl_secs: u64,
    pub refresh_token_ttl_secs: u64,
    pub magic_link_ttl_secs: u64,
    pub app_public_url: String,
    pub token_encryption_key: Option<Zeroizing<String>>,
    pub apple_jwks_url: String,
    pub apple_token_url: String,
    pub apple_revoke_url: String,
    pub apple_client_ids: Vec<String>,
    pub apple_team_id: Option<String>,
    pub apple_key_id: Option<String>,
    pub apple_private_key_pem: Option<Zeroizing<String>>,
    pub google_jwks_url: String,
    pub google_client_ids: Vec<String>,
    pub resend_api_key: Option<Zeroizing<String>>,
    pub resend_api_base_url: String,
    pub magic_link_from_email: String,
    pub stripe_api_base_url: String,
    pub stripe_secret_key: Option<Zeroizing<String>>,
    pub stripe_webhook_secret: Option<Zeroizing<String>>,
    pub stripe_price_id_monthly: Option<String>,
    pub stripe_price_id_yearly: Option<String>,
    pub stripe_webhook_tolerance_secs: u64,
    pub cleanup_bearer_token: Option<Zeroizing<String>>,
}

impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_db_token = self.database_auth_token.as_ref().map(|_| "[REDACTED]");
        let redacted_gemini_key = self.gemini_api_key.as_ref().map(|_| "[REDACTED]");
        let redacted_enc_key = self.token_encryption_key.as_ref().map(|_| "[REDACTED]");
        let redacted_apple_pem = self.apple_private_key_pem.as_ref().map(|_| "[REDACTED]");
        let redacted_resend_key = self.resend_api_key.as_ref().map(|_| "[REDACTED]");
        let redacted_stripe_key = self.stripe_secret_key.as_ref().map(|_| "[REDACTED]");
        let redacted_stripe_wh = self.stripe_webhook_secret.as_ref().map(|_| "[REDACTED]");
        let redacted_cleanup_tok = self.cleanup_bearer_token.as_ref().map(|_| "[REDACTED]");
        f.debug_struct("AppConfig")
            .field("app_env", &self.app_env)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("database_url", &self.database_url)
            .field("database_auth_token", &redacted_db_token)
            .field("cors_allowed_origins", &self.cors_allowed_origins)
            .field("auto_migrate", &self.auto_migrate)
            .field("gemini_api_key", &redacted_gemini_key)
            .field("gemini_paid_tier", &self.gemini_paid_tier)
            .field("gemini_api_base_url", &self.gemini_api_base_url)
            .field("gemini_filter_model", &self.gemini_filter_model)
            .field("gemini_premium_model", &self.gemini_premium_model)
            .field(
                "gemini_verify_models_on_startup",
                &self.gemini_verify_models_on_startup,
            )
            .field("jwt_secret", &"[REDACTED]")
            .field("ip_hash_secret", &"[REDACTED]")
            .field("stage2_timeout_ms", &self.stage2_timeout_ms)
            .field("sse_keep_alive_secs", &self.sse_keep_alive_secs)
            .field("burst_limit_per_minute", &self.burst_limit_per_minute)
            .field("trusted_proxy_hops", &self.trusted_proxy_hops)
            .field("access_token_ttl_secs", &self.access_token_ttl_secs)
            .field("refresh_token_ttl_secs", &self.refresh_token_ttl_secs)
            .field("magic_link_ttl_secs", &self.magic_link_ttl_secs)
            .field("app_public_url", &self.app_public_url)
            .field("token_encryption_key", &redacted_enc_key)
            .field("apple_jwks_url", &self.apple_jwks_url)
            .field("apple_token_url", &self.apple_token_url)
            .field("apple_revoke_url", &self.apple_revoke_url)
            .field("apple_client_ids", &self.apple_client_ids)
            .field("apple_team_id", &self.apple_team_id)
            .field("apple_key_id", &self.apple_key_id)
            .field("apple_private_key_pem", &redacted_apple_pem)
            .field("google_jwks_url", &self.google_jwks_url)
            .field("google_client_ids", &self.google_client_ids)
            .field("resend_api_key", &redacted_resend_key)
            .field("resend_api_base_url", &self.resend_api_base_url)
            .field("magic_link_from_email", &self.magic_link_from_email)
            .field("stripe_api_base_url", &self.stripe_api_base_url)
            .field("stripe_secret_key", &redacted_stripe_key)
            .field("stripe_webhook_secret", &redacted_stripe_wh)
            .field("stripe_price_id_monthly", &self.stripe_price_id_monthly)
            .field("stripe_price_id_yearly", &self.stripe_price_id_yearly)
            .field(
                "stripe_webhook_tolerance_secs",
                &self.stripe_webhook_tolerance_secs,
            )
            .field("cleanup_bearer_token", &redacted_cleanup_tok)
            .finish()
    }
}

impl AppConfig {
    /// Load server configuration from process environment variables.
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    /// Load server configuration using a custom lookup closure (useful for deterministic tests).
    pub fn from_lookup<F>(lookup: F) -> Result<Self, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let get = |key: &str| {
            lookup(key)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };

        let app_env = match get("APP_ENV") {
            Some(raw) => AppEnv::parse(&raw)?,
            None => AppEnv::Development,
        };

        let host = get("HOST").unwrap_or_else(|| DEFAULT_HOST.to_owned());

        let port = match get("PORT") {
            Some(raw) => raw
                .parse::<u16>()
                .map_err(|_| ConfigError::InvalidPort { value: raw })?,
            None => DEFAULT_PORT,
        };

        let database_url =
            get("TURSO_DATABASE_URL").unwrap_or_else(|| DEFAULT_DATABASE_URL.to_owned());
        let database_auth_token = get("TURSO_AUTH_TOKEN").map(Zeroizing::new);

        let cors_allowed_origins = parse_cors_origins(get("CORS_ALLOWED_ORIGINS").as_deref());

        let auto_migrate = match get("AUTO_MIGRATE") {
            Some(raw) => parse_bool("AUTO_MIGRATE", &raw)?,
            None => true,
        };

        let gemini_api_key = get("GEMINI_API_KEY").map(Zeroizing::new);
        let gemini_paid_tier = match get("GEMINI_PAID_TIER") {
            Some(raw) => parse_bool("GEMINI_PAID_TIER", &raw)?,
            None => false,
        };
        let gemini_api_base_url = get("GEMINI_API_BASE_URL")
            .unwrap_or_else(|| DEFAULT_GEMINI_API_BASE_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        if !gemini_api_base_url.starts_with("https://")
            && !gemini_api_base_url.starts_with("http://")
        {
            return Err(ConfigError::InvalidUrl {
                key: "GEMINI_API_BASE_URL",
                message: "must start with http:// or https://",
            });
        }

        let gemini_filter_model =
            get("GEMINI_FILTER_MODEL").unwrap_or_else(|| DEFAULT_GEMINI_FILTER_MODEL.to_owned());
        if !is_valid_model_id(&gemini_filter_model) {
            return Err(ConfigError::InvalidModelId {
                key: "GEMINI_FILTER_MODEL",
                value: gemini_filter_model,
            });
        }
        let gemini_premium_model =
            get("GEMINI_PREMIUM_MODEL").unwrap_or_else(|| DEFAULT_GEMINI_PREMIUM_MODEL.to_owned());
        if !is_valid_model_id(&gemini_premium_model) {
            return Err(ConfigError::InvalidModelId {
                key: "GEMINI_PREMIUM_MODEL",
                value: gemini_premium_model,
            });
        }
        let gemini_verify_models_on_startup = match get("GEMINI_VERIFY_MODELS_ON_STARTUP") {
            Some(raw) => parse_bool("GEMINI_VERIFY_MODELS_ON_STARTUP", &raw)?,
            None => false,
        };

        let jwt_secret =
            Zeroizing::new(get("JWT_SECRET").unwrap_or_else(|| DEV_DEFAULT_JWT_SECRET.to_owned()));
        let ip_hash_secret = Zeroizing::new(
            get("IP_HASH_SECRET").unwrap_or_else(|| DEV_DEFAULT_IP_HASH_SECRET.to_owned()),
        );

        let stage2_timeout_ms = match get("STAGE2_TIMEOUT_MS") {
            Some(raw) => parse_positive_u64("STAGE2_TIMEOUT_MS", &raw)?,
            None => DEFAULT_STAGE2_TIMEOUT_MS,
        };
        let sse_keep_alive_secs = match get("SSE_KEEP_ALIVE_SECS") {
            Some(raw) => parse_positive_u64("SSE_KEEP_ALIVE_SECS", &raw)?,
            None => DEFAULT_SSE_KEEP_ALIVE_SECS,
        };
        let burst_limit_per_minute = match get("BURST_LIMIT_PER_MINUTE") {
            Some(raw) => {
                let parsed = parse_positive_u64("BURST_LIMIT_PER_MINUTE", &raw)?;
                usize::try_from(parsed).map_err(|_| ConfigError::InvalidPositiveInt {
                    key: "BURST_LIMIT_PER_MINUTE",
                    value: raw,
                })?
            }
            None => DEFAULT_BURST_LIMIT_PER_MINUTE,
        };
        let trusted_proxy_hops = match get("TRUSTED_PROXY_HOPS") {
            Some(raw) => parse_non_negative_usize("TRUSTED_PROXY_HOPS", &raw)?,
            None => DEFAULT_TRUSTED_PROXY_HOPS,
        };

        let access_token_ttl_secs = match get("ACCESS_TOKEN_TTL_SECS") {
            Some(raw) => parse_positive_u64("ACCESS_TOKEN_TTL_SECS", &raw)?,
            None => DEFAULT_ACCESS_TOKEN_TTL_SECS,
        };
        let refresh_token_ttl_secs = match get("REFRESH_TOKEN_TTL_SECS") {
            Some(raw) => parse_positive_u64("REFRESH_TOKEN_TTL_SECS", &raw)?,
            None => DEFAULT_REFRESH_TOKEN_TTL_SECS,
        };
        let magic_link_ttl_secs = match get("MAGIC_LINK_TTL_SECS") {
            Some(raw) => parse_positive_u64("MAGIC_LINK_TTL_SECS", &raw)?,
            None => DEFAULT_MAGIC_LINK_TTL_SECS,
        };
        let app_public_url = get("APP_PUBLIC_URL")
            .unwrap_or_else(|| DEFAULT_APP_PUBLIC_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("APP_PUBLIC_URL", &app_public_url)?;

        let token_encryption_key = get("TOKEN_ENCRYPTION_KEY").map(Zeroizing::new);

        let apple_jwks_url = get("APPLE_JWKS_URL")
            .unwrap_or_else(|| DEFAULT_APPLE_JWKS_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("APPLE_JWKS_URL", &apple_jwks_url)?;

        let apple_token_url = get("APPLE_TOKEN_URL")
            .unwrap_or_else(|| DEFAULT_APPLE_TOKEN_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("APPLE_TOKEN_URL", &apple_token_url)?;

        let apple_revoke_url = get("APPLE_REVOKE_URL")
            .unwrap_or_else(|| DEFAULT_APPLE_REVOKE_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("APPLE_REVOKE_URL", &apple_revoke_url)?;

        let apple_client_ids = parse_csv_list(get("APPLE_CLIENT_IDS").as_deref());
        let apple_team_id = get("APPLE_TEAM_ID");
        let apple_key_id = get("APPLE_KEY_ID");
        let apple_private_key_pem =
            get("APPLE_PRIVATE_KEY_PEM").map(|raw| Zeroizing::new(raw.replace("\\n", "\n")));

        let google_jwks_url = get("GOOGLE_JWKS_URL")
            .unwrap_or_else(|| DEFAULT_GOOGLE_JWKS_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("GOOGLE_JWKS_URL", &google_jwks_url)?;

        let google_client_ids = parse_csv_list(get("GOOGLE_CLIENT_IDS").as_deref());

        let resend_api_key = get("RESEND_API_KEY").map(Zeroizing::new);
        let resend_api_base_url = get("RESEND_API_BASE_URL")
            .unwrap_or_else(|| DEFAULT_RESEND_API_BASE_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("RESEND_API_BASE_URL", &resend_api_base_url)?;

        let magic_link_from_email = get("MAGIC_LINK_FROM_EMAIL")
            .unwrap_or_else(|| DEFAULT_MAGIC_LINK_FROM_EMAIL.to_owned());

        let stripe_api_base_url = get("STRIPE_API_BASE_URL")
            .unwrap_or_else(|| DEFAULT_STRIPE_API_BASE_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        validate_http_url("STRIPE_API_BASE_URL", &stripe_api_base_url)?;

        let stripe_secret_key = get("STRIPE_SECRET_KEY").map(Zeroizing::new);
        let stripe_webhook_secret = get("STRIPE_WEBHOOK_SECRET").map(Zeroizing::new);
        let stripe_price_id_monthly = get("STRIPE_PRICE_ID_MONTHLY");
        let stripe_price_id_yearly = get("STRIPE_PRICE_ID_YEARLY");
        let stripe_webhook_tolerance_secs = match get("STRIPE_WEBHOOK_TOLERANCE_SECS") {
            Some(raw) => parse_positive_u64("STRIPE_WEBHOOK_TOLERANCE_SECS", &raw)?,
            None => DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECS,
        };
        let cleanup_bearer_token = get("CLEANUP_BEARER_TOKEN").map(Zeroizing::new);

        Ok(Self {
            app_env,
            host,
            port,
            database_url,
            database_auth_token,
            cors_allowed_origins,
            auto_migrate,
            gemini_api_key,
            gemini_paid_tier,
            gemini_api_base_url,
            gemini_filter_model,
            gemini_premium_model,
            gemini_verify_models_on_startup,
            jwt_secret,
            ip_hash_secret,
            stage2_timeout_ms,
            sse_keep_alive_secs,
            burst_limit_per_minute,
            trusted_proxy_hops,
            access_token_ttl_secs,
            refresh_token_ttl_secs,
            magic_link_ttl_secs,
            app_public_url,
            token_encryption_key,
            apple_jwks_url,
            apple_token_url,
            apple_revoke_url,
            apple_client_ids,
            apple_team_id,
            apple_key_id,
            apple_private_key_pem,
            google_jwks_url,
            google_client_ids,
            resend_api_key,
            resend_api_base_url,
            magic_link_from_email,
            stripe_api_base_url,
            stripe_secret_key,
            stripe_webhook_secret,
            stripe_price_id_monthly,
            stripe_price_id_yearly,
            stripe_webhook_tolerance_secs,
            cleanup_bearer_token,
        })
    }

    /// Key material used for encrypting/decrypting stored Apple refresh tokens.
    pub fn encryption_key_material(&self) -> &str {
        self.token_encryption_key
            .as_deref()
            .map(String::as_str)
            .unwrap_or(self.jwt_secret.as_str())
    }

    /// Enforce Gemini Paid Tier zero-retention policy and secret hygiene on startup.
    pub fn validate_paid_tier_policy(&self) -> Result<(), ConfigError> {
        if self.app_env.is_production_like() {
            if !self.gemini_paid_tier {
                return Err(ConfigError::PaidTierRequired);
            }

            let api_key = self.gemini_api_key.as_deref().map(String::as_str).ok_or(
                ConfigError::MissingSecret {
                    key: "GEMINI_API_KEY",
                },
            )?;
            if is_placeholder_secret(api_key) {
                return Err(ConfigError::WeakSecret {
                    key: "GEMINI_API_KEY",
                });
            }

            if !self.gemini_api_base_url.starts_with("https://") {
                return Err(ConfigError::InvalidUrl {
                    key: "GEMINI_API_BASE_URL",
                    message: "must use https:// in staging and production",
                });
            }

            if self.jwt_secret.len() < 32
                || self.jwt_secret.as_str() == DEV_DEFAULT_JWT_SECRET
                || is_placeholder_secret(&self.jwt_secret)
            {
                return Err(ConfigError::WeakSecret { key: "JWT_SECRET" });
            }

            if self.ip_hash_secret.len() < 32
                || self.ip_hash_secret.as_str() == DEV_DEFAULT_IP_HASH_SECRET
                || is_placeholder_secret(&self.ip_hash_secret)
            {
                return Err(ConfigError::WeakSecret {
                    key: "IP_HASH_SECRET",
                });
            }

            if let Some(enc_key) = self.token_encryption_key.as_deref()
                && (enc_key.len() < 32 || is_placeholder_secret(enc_key))
            {
                return Err(ConfigError::WeakSecret {
                    key: "TOKEN_ENCRYPTION_KEY",
                });
            }

            if !self.stripe_api_base_url.starts_with("https://") {
                return Err(ConfigError::InvalidUrl {
                    key: "STRIPE_API_BASE_URL",
                    message: "must use https:// in staging and production",
                });
            }

            if let Some(stripe_key) = self.stripe_secret_key.as_deref()
                && is_placeholder_secret(stripe_key)
            {
                return Err(ConfigError::WeakSecret {
                    key: "STRIPE_SECRET_KEY",
                });
            }

            if let Some(wh_secret) = self.stripe_webhook_secret.as_deref()
                && is_placeholder_secret(wh_secret)
            {
                return Err(ConfigError::WeakSecret {
                    key: "STRIPE_WEBHOOK_SECRET",
                });
            }

            if let Some(cleanup_tok) = self.cleanup_bearer_token.as_deref()
                && (cleanup_tok.len() < 32 || is_placeholder_secret(cleanup_tok))
            {
                return Err(ConfigError::WeakSecret {
                    key: "CLEANUP_BEARER_TOKEN",
                });
            }

            for (key, url) in [
                ("APP_PUBLIC_URL", self.app_public_url.as_str()),
                ("APPLE_JWKS_URL", self.apple_jwks_url.as_str()),
                ("APPLE_TOKEN_URL", self.apple_token_url.as_str()),
                ("APPLE_REVOKE_URL", self.apple_revoke_url.as_str()),
                ("GOOGLE_JWKS_URL", self.google_jwks_url.as_str()),
                ("RESEND_API_BASE_URL", self.resend_api_base_url.as_str()),
            ] {
                if !url.starts_with("https://") {
                    return Err(ConfigError::InvalidUrl {
                        key,
                        message: "must use https:// in staging and production",
                    });
                }
            }

            if self.database_url.trim().starts_with("http://") {
                return Err(ConfigError::InvalidUrl {
                    key: "TURSO_DATABASE_URL",
                    message: "must not use plaintext http:// in staging and production",
                });
            }

            if self.jwt_secret.as_str() == self.ip_hash_secret.as_str() {
                return Err(ConfigError::WeakSecret {
                    key: "IP_HASH_SECRET",
                });
            }

            if let Some(resend_key) = self.resend_api_key.as_deref()
                && is_placeholder_secret(resend_key)
            {
                return Err(ConfigError::WeakSecret {
                    key: "RESEND_API_KEY",
                });
            }
        } else if !self.gemini_paid_tier && self.gemini_api_key.is_some() {
            tracing::warn!(
                event = "gemini_paid_tier_disabled_dev_only",
                "GEMINI_PAID_TIER is false; free-tier keys must never be used with real user content"
            );
        }

        Ok(())
    }

    /// Deterministic configuration for unit and integration tests.
    pub fn for_test() -> Self {
        Self {
            app_env: AppEnv::Development,
            host: "127.0.0.1".to_owned(),
            port: 0,
            database_url: DEFAULT_DATABASE_URL.to_owned(),
            database_auth_token: None,
            cors_allowed_origins: merge_capacitor_origins(
                DEFAULT_CORS_ORIGINS
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
            ),
            auto_migrate: true,
            gemini_api_key: Some(Zeroizing::new("test-gemini-paid-api-key".to_owned())),
            gemini_paid_tier: true,
            gemini_api_base_url: DEFAULT_GEMINI_API_BASE_URL.to_owned(),
            gemini_filter_model: DEFAULT_GEMINI_FILTER_MODEL.to_owned(),
            gemini_premium_model: DEFAULT_GEMINI_PREMIUM_MODEL.to_owned(),
            gemini_verify_models_on_startup: false,
            jwt_secret: Zeroizing::new(DEV_DEFAULT_JWT_SECRET.to_owned()),
            ip_hash_secret: Zeroizing::new(DEV_DEFAULT_IP_HASH_SECRET.to_owned()),
            stage2_timeout_ms: DEFAULT_STAGE2_TIMEOUT_MS,
            sse_keep_alive_secs: DEFAULT_SSE_KEEP_ALIVE_SECS,
            burst_limit_per_minute: DEFAULT_BURST_LIMIT_PER_MINUTE,
            trusted_proxy_hops: DEFAULT_TRUSTED_PROXY_HOPS,
            access_token_ttl_secs: DEFAULT_ACCESS_TOKEN_TTL_SECS,
            refresh_token_ttl_secs: DEFAULT_REFRESH_TOKEN_TTL_SECS,
            magic_link_ttl_secs: DEFAULT_MAGIC_LINK_TTL_SECS,
            app_public_url: DEFAULT_APP_PUBLIC_URL.to_owned(),
            token_encryption_key: None,
            apple_jwks_url: DEFAULT_APPLE_JWKS_URL.to_owned(),
            apple_token_url: DEFAULT_APPLE_TOKEN_URL.to_owned(),
            apple_revoke_url: DEFAULT_APPLE_REVOKE_URL.to_owned(),
            apple_client_ids: Vec::new(),
            apple_team_id: None,
            apple_key_id: None,
            apple_private_key_pem: None,
            google_jwks_url: DEFAULT_GOOGLE_JWKS_URL.to_owned(),
            google_client_ids: Vec::new(),
            resend_api_key: None,
            resend_api_base_url: DEFAULT_RESEND_API_BASE_URL.to_owned(),
            magic_link_from_email: DEFAULT_MAGIC_LINK_FROM_EMAIL.to_owned(),
            stripe_api_base_url: DEFAULT_STRIPE_API_BASE_URL.to_owned(),
            stripe_secret_key: None,
            stripe_webhook_secret: None,
            stripe_price_id_monthly: None,
            stripe_price_id_yearly: None,
            stripe_webhook_tolerance_secs: DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECS,
            cleanup_bearer_token: None,
        }
    }
}

fn is_valid_model_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !value.contains("..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

fn validate_http_url(key: &'static str, value: &str) -> Result<(), ConfigError> {
    if !value.starts_with("https://") && !value.starts_with("http://") {
        return Err(ConfigError::InvalidUrl {
            key,
            message: "must start with http:// or https://",
        });
    }
    Ok(())
}

fn parse_csv_list(raw: Option<&str>) -> Vec<String> {
    raw.map(|value| {
        value
            .split(',')
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .map(str::to_owned)
            .collect()
    })
    .unwrap_or_default()
}

fn is_placeholder_secret(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    lower.is_empty()
        || lower.starts_with("replace_with")
        || lower.starts_with("your_")
        || lower.contains("changeme")
        || lower.contains("placeholder")
}

fn parse_bool(key: &'static str, raw: &str) -> Result<bool, ConfigError> {
    match raw.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Ok(true),
        "0" | "false" | "no" | "off" => Ok(false),
        _ => Err(ConfigError::InvalidBool {
            key,
            value: raw.to_owned(),
        }),
    }
}

fn parse_positive_u64(key: &'static str, raw: &str) -> Result<u64, ConfigError> {
    let parsed = raw
        .parse::<u64>()
        .map_err(|_| ConfigError::InvalidPositiveInt {
            key,
            value: raw.to_owned(),
        })?;
    if parsed == 0 {
        return Err(ConfigError::InvalidPositiveInt {
            key,
            value: raw.to_owned(),
        });
    }
    Ok(parsed)
}

fn parse_non_negative_usize(key: &'static str, raw: &str) -> Result<usize, ConfigError> {
    raw.parse::<usize>()
        .map_err(|_| ConfigError::InvalidNonNegativeInt {
            key,
            value: raw.to_owned(),
        })
}

fn parse_cors_origins(raw: Option<&str>) -> Vec<String> {
    let base = match raw {
        Some(value) => {
            let parsed: Vec<String> = value
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect();
            if parsed.is_empty() {
                DEFAULT_CORS_ORIGINS
                    .into_iter()
                    .map(str::to_owned)
                    .collect()
            } else {
                parsed
            }
        }
        None => DEFAULT_CORS_ORIGINS
            .into_iter()
            .map(str::to_owned)
            .collect(),
    };

    merge_capacitor_origins(base)
}

fn merge_capacitor_origins(origins: Vec<String>) -> Vec<String> {
    let mut merged = Vec::new();
    for origin in origins
        .into_iter()
        .chain(CAPACITOR_CORS_ORIGINS.into_iter().map(str::to_owned))
    {
        if !merged.iter().any(|existing| existing == &origin) {
            merged.push(origin);
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn lookup_from<'a>(
        pairs: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .collect();
        move |key| map.get(key).cloned()
    }

    #[test]
    fn defaults_and_redaction_work() {
        let cfg = AppConfig::from_lookup(lookup_from([])).expect("defaults should parse");
        assert_eq!(cfg.app_env, AppEnv::Development);
        assert_eq!(cfg.stage2_timeout_ms, 12_000);
        assert_eq!(cfg.sse_keep_alive_secs, 15);
        assert_eq!(cfg.burst_limit_per_minute, 10);
        assert_eq!(cfg.gemini_filter_model, "gemini-3.5-flash-lite");
        assert_eq!(cfg.gemini_premium_model, "gemini-4-hydrogen");

        let mut with_secret = cfg.clone();
        with_secret.gemini_api_key = Some(Zeroizing::new("AIzaSuperSecretKeyValue".to_owned()));
        with_secret.stripe_secret_key =
            Some(Zeroizing::new("sk_live_SuperSecretStripe".to_owned()));
        with_secret.stripe_webhook_secret =
            Some(Zeroizing::new("whsec_SuperSecretWebhook".to_owned()));
        with_secret.cleanup_bearer_token = Some(Zeroizing::new(
            "cleanup-bearer-token-super-secret-32b".to_owned(),
        ));
        let dbg = format!("{with_secret:?}");
        assert!(!dbg.contains("AIzaSuperSecretKeyValue"));
        assert!(!dbg.contains("sk_live_SuperSecretStripe"));
        assert!(!dbg.contains("whsec_SuperSecretWebhook"));
        assert!(!dbg.contains("cleanup-bearer-token-super-secret-32b"));
        assert!(!dbg.contains(DEV_DEFAULT_JWT_SECRET));
        assert!(!dbg.contains(DEV_DEFAULT_IP_HASH_SECRET));
        assert!(dbg.contains("[REDACTED]"));
    }

    #[test]
    fn production_rejects_unpaid_tier_or_missing_secrets() {
        let unpaid = AppConfig::from_lookup(lookup_from([
            ("APP_ENV", "production"),
            ("GEMINI_PAID_TIER", "false"),
            ("GEMINI_API_KEY", "real-paid-tier-api-key-123456"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
        ]))
        .expect("parse");
        assert_eq!(
            unpaid.validate_paid_tier_policy(),
            Err(ConfigError::PaidTierRequired)
        );

        let missing_key = AppConfig::from_lookup(lookup_from([
            ("APP_ENV", "staging"),
            ("GEMINI_PAID_TIER", "true"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
        ]))
        .expect("parse");
        assert_eq!(
            missing_key.validate_paid_tier_policy(),
            Err(ConfigError::MissingSecret {
                key: "GEMINI_API_KEY"
            })
        );

        let weak_jwt = AppConfig::from_lookup(lookup_from([
            ("APP_ENV", "production"),
            ("GEMINI_PAID_TIER", "true"),
            ("GEMINI_API_KEY", "real-paid-tier-api-key-123456"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
        ]))
        .expect("parse");
        assert_eq!(
            weak_jwt.validate_paid_tier_policy(),
            Err(ConfigError::WeakSecret { key: "JWT_SECRET" })
        );

        let valid_prod = AppConfig::from_lookup(lookup_from([
            ("APP_ENV", "production"),
            ("GEMINI_PAID_TIER", "true"),
            ("GEMINI_API_KEY", "real-paid-tier-api-key-123456"),
            ("JWT_SECRET", "prod-jwt-secret-with-more-than-32-chars!!"),
            ("IP_HASH_SECRET", "prod-ip-secret-with-more-than-32-chars!"),
            ("APP_PUBLIC_URL", "https://tobari-app.com"),
        ]))
        .expect("parse");
        assert_eq!(valid_prod.validate_paid_tier_policy(), Ok(()));
    }
}
