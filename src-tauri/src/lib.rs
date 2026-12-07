mod ai;
mod cli;
mod export;
mod ssh;
mod storage;
mod sysinfo;
mod updater;

use tauri::Manager;
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, Layer};

/// Build timestamp injected by build.rs at compile time. Surfaced to the
/// frontend so the About dialog can show "built on YYYY-MM-DD" alongside
/// the version number.
#[tauri::command]
fn get_build_info() -> Result<String, String> {
    Ok(env!("QUERYDEN_BUILD_DATE").to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Workaround for WebKitGTK crash/CPU issues on Linux
    // These must be set BEFORE WebKit initializes
    #[cfg(target_os = "linux")]
    {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    // The env filter applies to log output only (a per-layer filter). As a
    // global filter it would also switch off sqlx's PostgreSQL NOTICE events,
    // which the SQL plugin captures to show RAISE NOTICE output in the console.
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::fmt::layer().with_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| "queryden=debug,tauri=info".into()),
            ),
        )
        .with(tauri_plugin_sql::notice_capture_layer())
        .init();

    info!("Starting QueryDen...");

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .build(),
        )
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            storage::save_connections,
            storage::load_connections,
            storage::export_connections,
            storage::import_connections,
            storage::import_connections_advanced,
            storage::save_settings,
            storage::load_settings,
            storage::save_query_history,
            storage::load_query_history,
            storage::save_saved_queries,
            storage::load_saved_queries,
            storage::save_local_history,
            storage::load_local_history,
            storage::clear_local_history,
            storage::save_keymaps,
            storage::load_keymaps,
            storage::save_templates,
            storage::load_templates,
            storage::get_app_data_path,
            storage::save_vault_credentials,
            storage::load_vault_credentials,
            storage::save_folders,
            storage::load_folders,
            storage::save_sessions,
            storage::load_sessions,
            storage::get_master_key_storage_status,
            sysinfo::get_system_info,
            get_build_info,
            export::export_xlsx,
            cli::cli_check_tools,
            cli::cli_list_cached,
            cli::cli_remove_cached,
            cli::cli_check_tool,
            cli::cli_check_system_tool,
            cli::cli_ensure,
            cli::cli_get_version,
            cli::cli_detect_pg_version,
            cli::cli_download_version,
            cli::cli_execute_query,
            cli::cli_list_databases,
            cli::cli_test_connection,
            ssh::create_ssh_tunnel,
            ssh::close_ssh_tunnel,
            ssh::get_tunnel_status,
            ssh::close_all_tunnels,
            ssh::test_ssh_connection,
            updater::check_for_update_on_channel,
            ai::ai_list_models,
            ai::ai_complete,
        ])
        .setup(|app| {
            info!("QueryDen application setup complete");
            // Register the CLI manager as app state so commands can access it
            let cli = cli::CliManager::new(app.handle());
            app.manage(cli);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}