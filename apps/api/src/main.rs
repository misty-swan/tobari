use std::{net::SocketAddr, sync::Arc};

use tobari_api::{
    build_router, config::AppConfig, db::DbPool, llm::gemini::verify_gemini_models_startup,
    migrations::run_migrations, state::AppState, telemetry::init_tracing,
};
use tokio::net::TcpListener;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    init_tracing();

    let config = AppConfig::from_env()?;
    let db = DbPool::from_config(&config).await?;

    let migrate_only = std::env::args().any(|arg| arg == "--migrate-only");
    if migrate_only || config.auto_migrate {
        let applied = run_migrations(&db).await?;
        tracing::info!(event = "migrations_completed", applied_count = applied);
    }

    if migrate_only {
        return Ok(());
    }

    if let Err(err) = config.validate_paid_tier_policy() {
        tracing::error!(event = "startup_config_policy_failed", error = %err);
        return Err(err.into());
    }

    if config.gemini_verify_models_on_startup {
        if let Err(err) = verify_gemini_models_startup(&config).await {
            tracing::error!(event = "startup_gemini_verify_failed", error = %err);
            return Err(err.into());
        }
        tracing::info!(event = "startup_gemini_verify_succeeded");
    }

    let bind_addr = format!("{}:{}", config.host, config.port);
    let listener = TcpListener::bind(&bind_addr).await?;
    tracing::info!(event = "server_listening", host = %config.host, port = config.port);

    let state = AppState::new(db, Arc::new(config));
    let app = build_router(state);

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sigterm) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sigterm.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }

    tracing::info!(event = "server_shutting_down");
}
