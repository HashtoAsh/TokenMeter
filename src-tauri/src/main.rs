#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod balance;
mod commands;
mod models;
mod proxy;
mod secrets;
mod storage;

use models::{AppState, ProxyStatus};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use storage::Storage;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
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

fn run_proxy_only(args: &[String]) -> Result<(), String> {
    let mut config_path: Option<PathBuf> = None;
    let mut db_path: Option<PathBuf> = None;
    let mut pricing_path: Option<PathBuf> = None;
    let mut port_override: Option<u16> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--config" if i + 1 < args.len() => {
                config_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--db" if i + 1 < args.len() => {
                db_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--pricing" if i + 1 < args.len() => {
                pricing_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--port" if i + 1 < args.len() => {
                let p = args[i + 1]
                    .parse::<u16>()
                    .map_err(|e| format!("Invalid --port value: {e}"))?;
                port_override = Some(p);
                i += 2;
            }
            other => {
                return Err(format!("Unknown --proxy-only argument: {other}"));
            }
        }
    }

    let config_path = config_path.ok_or_else(|| "Missing --config <path>".to_string())?;
    let db_path = db_path.ok_or_else(|| "Missing --db <path>".to_string())?;
    let pricing_path = pricing_path
        .unwrap_or_else(|| config_path.with_file_name("pricing_overrides.json"));

    let config = commands::load_config(&config_path);
    let port = port_override.unwrap_or(config.proxy.port);
    let storage = Arc::new(Storage::new(db_path)?);
    let shared_config = Arc::new(RwLock::new(config));
    let provider_lookup: proxy::handler::ProviderLookup = Arc::new(move |id: &str| {
        let cfg = shared_config.read().unwrap_or_else(|e| e.into_inner());
        cfg.providers.iter().find(|p| p.id == id).cloned()
    });

    let ctx = Arc::new(proxy::ProxyContext::new(
        storage,
        provider_lookup,
        pricing_path,
        None,
    ));

    let rt = tokio::runtime::Runtime::new()
        .map_err(|e| format!("Failed to create Tokio runtime: {e}"))?;

    rt.block_on(async move {
        let handle = proxy::start_proxy_listener(port, ctx).await?;
        let bound_port = handle.port();
        {
            use std::io::Write;
            println!("READY {{\"port\":{bound_port}}}");
            let _ = std::io::stdout().flush();
        }

        // Wait until stdin closes or Ctrl-C is received.
        let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = [0u8; 64];
            let mut stdin = std::io::stdin();
            loop {
                match stdin.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
            }
            let _ = done_tx.send(());
        });

        tokio::select! {
            _ = done_rx => {}
            _ = tokio::signal::ctrl_c() => {}
        }

        handle.stop().await;
        Ok::<(), String>(())
    })
}

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();

    let raw_args: Vec<String> = std::env::args().collect();
    if let Some(pos) = raw_args.iter().position(|a| a == "--proxy-only") {
        if let Err(e) = run_proxy_only(&raw_args[pos + 1..]) {
            eprintln!("proxy-only error: {e}");
            std::process::exit(1);
        }
        return;
    }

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

            let balance_state = Arc::clone(&state);
            let proxy_state = Arc::clone(&state);
            let proxy_manager = Arc::new(proxy::ProxyManager::new());
            let startup_proxy_manager = Arc::clone(&proxy_manager);
            app.manage(state);
            app.manage(proxy_manager);

            let proxy_app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let status =
                    commands::restart_proxy_internal(&proxy_app_handle, &proxy_state, &startup_proxy_manager).await;
                let _ = proxy_app_handle.emit("proxy-status", status);
            });

            balance::scheduler::spawn_balance_scheduler(balance_state, app.handle().clone());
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
