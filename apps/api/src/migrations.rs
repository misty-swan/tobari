use crate::db::{DbError, DbPool};

/// Single source of truth SQL migration embedded directly from `tobari-docs/schemas/`.
pub const INITIAL_SCHEMA_SQL: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tobari-docs/schemas/001_initial_schema.sql"
));

struct Migration {
    version: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[Migration {
    version: "001_initial_schema",
    sql: INITIAL_SCHEMA_SQL,
}];

/// Apply any unrecorded migrations idempotently and return the number newly applied.
pub async fn run_migrations(pool: &DbPool) -> Result<usize, DbError> {
    let conn = pool.connect().await?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS _schema_migrations (
            version TEXT PRIMARY KEY,
            applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );",
    )
    .await?;

    let mut applied_count = 0usize;

    for migration in MIGRATIONS {
        let mut rows = conn
            .query(
                "SELECT 1 FROM _schema_migrations WHERE version = ?1 LIMIT 1;",
                [migration.version],
            )
            .await?;

        if rows.next().await?.is_some() {
            continue;
        }
        drop(rows);

        conn.execute_batch(migration.sql).await?;
        conn.execute("PRAGMA foreign_keys = ON;", ()).await?;
        conn.execute(
            "INSERT INTO _schema_migrations (version) VALUES (?1);",
            [migration.version],
        )
        .await?;
        applied_count += 1;
    }

    Ok(applied_count)
}
