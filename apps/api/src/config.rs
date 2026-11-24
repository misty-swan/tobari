use std::fmt;

const DEFAULT_HOST: &str = "0.0.0.0";
const DEFAULT_PORT: u16 = 8080;
const DEFAULT_DATABASE_URL: &str = ":memory:";
const DEFAULT_CORS_ORIGINS: [&str; 2] = ["http://localhost:5173", "http://127.0.0.1:5173"];
const CAPACITOR_CORS_ORIGINS: [&str; 2] = ["capacitor://localhost", "https://localhost"];

/// Errors returned while loading [`AppConfig`] from environment variables.
#[derive(Debug)]
pub enum ConfigError {
    InvalidPort { value: String },
    InvalidBool { key: &'static str, value: String },
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidPort { value } => write!(f, "invalid PORT value: '{value}'"),
            Self::InvalidBool { key, value } => {
                write!(f, "invalid boolean value for {key}: '{value}'")
            }
        }
    }
}

impl std::error::Error for ConfigError {}

/// Runtime configuration for the tobari API server.
#[derive(Clone, PartialEq, Eq)]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub database_auth_token: Option<String>,
    pub cors_allowed_origins: Vec<String>,
    pub auto_migrate: bool,
}

impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_token = self.database_auth_token.as_ref().map(|_| "[REDACTED]");
        f.debug_struct("AppConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("database_url", &self.database_url)
            .field("database_auth_token", &redacted_token)
            .field("cors_allowed_origins", &self.cors_allowed_origins)
            .field("auto_migrate", &self.auto_migrate)
            .finish()
    }
}

impl AppConfig {
    /// Load server configuration from process environment variables.
    pub fn from_env() -> Result<Self, ConfigError> {
        let host = non_empty_env("HOST").unwrap_or_else(|| DEFAULT_HOST.to_owned());

        let port = match non_empty_env("PORT") {
            Some(raw) => raw
                .parse::<u16>()
                .map_err(|_| ConfigError::InvalidPort { value: raw })?,
            None => DEFAULT_PORT,
        };

        let database_url =
            non_empty_env("TURSO_DATABASE_URL").unwrap_or_else(|| DEFAULT_DATABASE_URL.to_owned());
        let database_auth_token = non_empty_env("TURSO_AUTH_TOKEN");

        let cors_allowed_origins =
            parse_cors_origins(non_empty_env("CORS_ALLOWED_ORIGINS").as_deref());

        let auto_migrate = match non_empty_env("AUTO_MIGRATE") {
            Some(raw) => parse_bool("AUTO_MIGRATE", &raw)?,
            None => true,
        };

        Ok(Self {
            host,
            port,
            database_url,
            database_auth_token,
            cors_allowed_origins,
            auto_migrate,
        })
    }

    /// Deterministic configuration for unit and integration tests.
    pub fn for_test() -> Self {
        Self {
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
        }
    }
}

fn non_empty_env(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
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
