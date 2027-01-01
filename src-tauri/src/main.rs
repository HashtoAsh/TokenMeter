#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod models;
mod storage;

use models::{AppState, ProxyStatus};
use std::sync::{Arc, RwLock};
use storage::Storage;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};
use tauri_plugin_autostart::MacosLauncher;

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn setup_tray(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "隐藏主窗口", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show, &hide, &sep, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("TokenMeter")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    log::info!("TokenMeter starting...");

    tauri::Builder::default()
        // single-instance must be registered first in Tauri 2.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&config_dir)?;
            std::fs::create_dir_all(&data_dir)?;

            let config_path = config_dir.join("config.json");
            let pricing_path = config_dir.join("pricing_overrides.json");
            let db_path = data_dir.join("tokenmeter.db");

            let config = commands::load_config(&config_path);
            log::info!(
                "Loaded config v{} ({} providers) from {}",
                config.version,
                config.providers.len(),
                config_path.display()
            );

            let storage = Arc::new(Storage::new(db_path.clone()).map_err(|e| {
                log::error!("Failed to initialize SQLite v2 database: {e}");
                std::io::Error::new(std::io::ErrorKind::Other, e)
            })?);

            match storage.cleanup_older_than_days(config.retention_days) {
                Ok(n) if n > 0 => log::info!("Cleaned {n} expired records on startup"),
                Ok(_) => {}
                Err(e) => log::warn!("Startup retention cleanup failed: {e}"),
            }

            let initial_proxy_status = ProxyStatus {
                running: false,
                port: config.proxy.port,
                error: None,
            };

            let state = Arc::new(AppState {
                config: RwLock::new(config),
                storage,
                config_path,
                pricing_path,
                proxy_status: RwLock::new(initial_proxy_status),
            });

            app.manage(state);
            setup_tray(app.handle())?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_overview,
            commands::list_requests,
            commands::get_config,
            commands::save_config,
            commands::list_provider_presets,
            commands::upsert_provider,
            commands::delete_provider,
            commands::get_proxy_status,
            commands::restart_proxy,
            commands::set_balance_key,
            commands::clear_balance_key,
            commands::get_balances,
            commands::refresh_balances,
            commands::get_pricing,
            commands::save_pricing,
            commands::export_csv,
            commands::get_autostart,
            commands::set_autostart,
        ])
        .run(tauri::generate_context!())
        .expect("Failed to run TokenMeter");
}
