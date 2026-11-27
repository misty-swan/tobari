use std::{fmt, path::Path, sync::Arc};

use crate::config::AppConfig;

/// Database connection and query errors.
#[derive(Debug)]
pub enum DbError {
    Libsql(libsql::Error),
    Config(String),
    HealthCheckFailed,
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Libsql(err) => write!(f, "database error: {err}"),
            Self::Config(msg) => write!(f, "database configuration error: {msg}"),
            Self::HealthCheckFailed => write!(f, "database health check returned no rows"),
        }
    }
}

impl std::error::Error for DbError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Libsql(err) => Some(err),
            Self::Config(_) | Self::HealthCheckFailed => None,
        }
    }
}

impl From<libsql::Error> for DbError {
    fn from(value: libsql::Error) -> Self {
        Self::Libsql(value)
    }
}

enum DbInner {
    /// Remote Turso or local file SQLite: opens a fresh connection per `connect()` call
    /// and enforces `PRAGMA foreign_keys = ON;` on every connection.
    Database(libsql::Database),
    /// In-memory SQLite: keeps one connection alive so schema/data persist across calls,
    /// while still executing `PRAGMA foreign_keys = ON;` on initialization and every `connect()`.
    InMemory {
        _database: libsql::Database,
        connection: libsql::Connection,
    },
}

/// Thread-safe handle to Turso (remote libSQL), local SQLite file, or in-memory SQLite.
///
/// Every call to [`DbPool::connect`] executes `PRAGMA foreign_keys = ON;` because SQLite/libSQL
/// enables foreign-key enforcement per connection rather than persistently in the database file.
#[derive(Clone)]
pub struct DbPool {
    inner: Arc<DbInner>,
}

impl DbPool {
    /// Construct a database pool from [`AppConfig`].
    pub async fn from_config(config: &AppConfig) -> Result<Self, DbError> {
        let url = config.database_url.trim();
        if url == ":memory:" {
            return Self::in_memory().await;
        }

        if url.starts_with("libsql://") || url.starts_with("https://") || url.starts_with("http://")
        {
            let token = config
                .database_auth_token
                .as_deref()
                .map(String::as_str)
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .ok_or_else(|| {
                    DbError::Config(
                        "TURSO_AUTH_TOKEN is required when TURSO_DATABASE_URL is a remote URL"
                            .to_owned(),
                    )
                })?;

            return Self::remote(url.to_owned(), token.to_owned()).await;
        }

        let file_path = url.strip_prefix("file:").unwrap_or(url);
        Self::local_file(file_path).await
    }

    /// Open an in-memory SQLite database for tests and ephemeral local runs.
    pub async fn in_memory() -> Result<Self, DbError> {
        let database = libsql::Builder::new_local(":memory:").build().await?;
        let connection = database.connect()?;
        enforce_foreign_keys(&connection).await?;
        Ok(Self {
            inner: Arc::new(DbInner::InMemory {
                _database: database,
                connection,
            }),
        })
    }

    /// Open a local file-backed SQLite database.
    pub async fn local_file(path: impl AsRef<Path>) -> Result<Self, DbError> {
        let database = libsql::Builder::new_local(path).build().await?;
        Ok(Self {
            inner: Arc::new(DbInner::Database(database)),
        })
    }

    /// Connect to a remote Turso / libSQL database over HTTPS/hrana.
    pub async fn remote(url: String, auth_token: String) -> Result<Self, DbError> {
        let database = libsql::Builder::new_remote(url, auth_token).build().await?;
        Ok(Self {
            inner: Arc::new(DbInner::Database(database)),
        })
    }

    /// Acquire a connection with `PRAGMA foreign_keys = ON;` enforced.
    pub async fn connect(&self) -> Result<libsql::Connection, DbError> {
        let conn = match self.inner.as_ref() {
            DbInner::Database(database) => database.connect()?,
            DbInner::InMemory { connection, .. } => connection.clone(),
        };
        enforce_foreign_keys(&conn).await?;
        Ok(conn)
    }

    /// Verify database connectivity for readiness/health probes.
    pub async fn health_check(&self) -> Result<(), DbError> {
        let conn = self.connect().await?;
        let mut rows = conn.query("SELECT 1", ()).await?;
        if rows.next().await?.is_none() {
            return Err(DbError::HealthCheckFailed);
        }
        Ok(())
    }
}

async fn enforce_foreign_keys(conn: &libsql::Connection) -> Result<(), DbError> {
    conn.execute("PRAGMA foreign_keys = ON;", ()).await?;
    Ok(())
}
