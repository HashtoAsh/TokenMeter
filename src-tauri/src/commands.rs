use crate::models::*;
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_autostart::ManagerExt;

/// Load v2 `config.json` from `path`. Missing files fall back to defaults and are created.
/// Corrupt files are backed up with a timestamp before falling back to defaults.
pub fn load_config(path: &Path) -> AppConfig {
    if !path.exists() {
        let cfg = AppConfig::default();
        if let Err(e) = save_config_to_disk(&cfg, path) {
            log::warn!("Failed to write initial config {}: {e}", path.display());
        }
        return cfg;
    }

    let content = match std::fs::read_to_string(path) {
        Ok(c) => c,
        Err(e) => {
            log::error!("Failed to read config {}: {e}", path.display());
            return AppConfig::default();
        }
    };

    match serde_json::from_str::<AppConfig>(&content) {
        Ok(mut cfg) => {
            normalize_config(&mut cfg);
            cfg
        }
        Err(e) => {
            let bak = path.with_file_name(format!(
                "config.json.bak.{}",
                chrono::Utc::now().format("%Y%m%d%H%M%S")
            ));
            log::error!(
                "Failed to parse config {}: {e}; backing up to {}",
                path.display(),
                bak.display()
            );
            let _ = std::fs::rename(path, &bak);
            let cfg = AppConfig::default();
            let _ = save_config_to_disk(&cfg, path);
            cfg
        }
    }
}

pub fn save_config_to_disk(config: &AppConfig, path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create config dir {}: {e}", parent.display()))?;
        }
    }
    let content = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    std::fs::write(path, content)
        .map_err(|e| format!("Failed to write config {}: {e}", path.display()))?;
    Ok(())
}

fn normalize_config(cfg: &mut AppConfig) {
    cfg.version = CONFIG_VERSION;
    if cfg.proxy.port == 0 {
        cfg.proxy.port = DEFAULT_PROXY_PORT;
    }
    if cfg.retention_days == 0 {
        cfg.retention_days = DEFAULT_RETENTION_DAYS;
    }
    if cfg.balance_refresh_minutes == 0 {
        cfg.balance_refresh_minutes = DEFAULT_BALANCE_REFRESH_MINUTES;
    }
    if cfg.budget.currency.trim().is_empty() {
        cfg.budget.currency = "CNY".to_string();
    }
}

fn validate_provider(p: &ProviderConfig) -> Result<(), String> {
    if p.id.trim().is_empty() {
        return Err("Provider id is required".to_string());
    }
    if p.name.trim().is_empty() {
        return Err("Provider name is required".to_string());
    }
    if p.base_url.trim().is_empty() {
        return Err("Provider baseUrl is required".to_string());
    }
    if !VALID_PROTOCOLS.contains(&p.protocol.as_str()) {
        return Err(format!(
            "Invalid protocol '{}'. Expected one of: {}",
            p.protocol,
            VALID_PROTOCOLS.join(", ")
        ));
    }
    if p.currency.trim().is_empty() {
        return Err("Provider currency is required".to_string());
    }
    Ok(())
}

fn load_pricing_from_disk(path: &Path) -> Result<PricingTableDto, String> {
    if !path.exists() {
        return Ok(PricingTableDto::default());
    }
    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("Failed to read pricing overrides {}: {e}", path.display()))?;
    serde_json::from_str::<PricingTableDto>(&content)
        .map_err(|e| format!("Failed to parse pricing overrides {}: {e}", path.display()))
}

fn save_pricing_to_disk(pricing: &PricingTableDto, path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create config dir {}: {e}", parent.display()))?;
        }
    }
    let content = serde_json::to_string_pretty(pricing)
        .map_err(|e| format!("Failed to serialize pricing overrides: {e}"))?;
    std::fs::write(path, content)
        .map_err(|e| format!("Failed to write pricing overrides {}: {e}", path.display()))?;
    Ok(())
}

// ========== Analytics & Requests ==========

#[tauri::command]
pub fn get_overview(state: State<'_, Arc<AppState>>, range: String) -> Result<Overview, String> {
    state.storage.get_overview(&range)
}

#[tauri::command]
pub fn list_requests(
    state: State<'_, Arc<AppState>>,
    params: Option<ListRequestsParams>,
) -> Result<Vec<RequestRecord>, String> {
    state.storage.list_requests(&params.unwrap_or_default())
}

#[tauri::command]
pub fn export_csv(state: State<'_, Arc<AppState>>, range: String) -> Result<String, String> {
    state.storage.export_csv(&range)
}

// ========== Config & Providers ==========

#[tauri::command]
pub fn get_config(state: State<'_, Arc<AppState>>) -> Result<AppConfig, String> {
    let cfg = state.config.read().unwrap_or_else(|e| e.into_inner());
    Ok(cfg.clone())
}

#[tauri::command]
pub fn save_config(
    state: State<'_, Arc<AppState>>,
    mut config: AppConfig,
) -> Result<AppConfig, String> {
    for p in &config.providers {
        validate_provider(p)?;
    }
    normalize_config(&mut config);
    save_config_to_disk(&config, &state.config_path)?;
    let mut current = state.config.write().unwrap_or_else(|e| e.into_inner());
    *current = config.clone();
    Ok(config)
}

#[tauri::command]
pub fn list_provider_presets() -> Result<Vec<ProviderPresetDto>, String> {
    let file = tm_core::default_provider_presets()
        .map_err(|e| format!("Failed to load built-in provider presets: {e}"))?;
    Ok(file
        .presets
        .into_iter()
        .map(|p| ProviderPresetDto {
            inject_stream_usage: p.should_inject_stream_usage(),
            id: p.id,
            name: p.name,
            base_url: p.base_url,
            protocol: p.protocol.as_str().to_string(),
            currency: p.currency,
            balance_adapter: p.balance_adapter,
            docs_url: p.docs_url,
            note: p.note,
            source_url: p.source_url,
        })
        .collect())
}

#[tauri::command]
pub fn upsert_provider(
    state: State<'_, Arc<AppState>>,
    provider: ProviderConfig,
) -> Result<AppConfig, String> {
    validate_provider(&provider)?;
    let mut cfg = state.config.write().unwrap_or_else(|e| e.into_inner());
    if let Some(existing) = cfg.providers.iter_mut().find(|p| p.id == provider.id) {
        *existing = provider;
    } else {
        cfg.providers.push(provider);
    }
    normalize_config(&mut cfg);
    save_config_to_disk(&cfg, &state.config_path)?;
    Ok(cfg.clone())
}

#[tauri::command]
pub fn delete_provider(state: State<'_, Arc<AppState>>, id: String) -> Result<AppConfig, String> {
    let mut cfg = state.config.write().unwrap_or_else(|e| e.into_inner());
    cfg.providers.retain(|p| p.id != id);
    save_config_to_disk(&cfg, &state.config_path)?;
    Ok(cfg.clone())
}

// ========== Proxy ==========

pub async fn restart_proxy_internal(
    app: &AppHandle,
    state: &Arc<AppState>,
    proxy_manager: &crate::proxy::ProxyManager,
) -> ProxyStatus {
    let (enabled, port) = {
        let cfg = state.config.read().unwrap_or_else(|e| e.into_inner());
        (cfg.proxy.enabled, cfg.proxy.port)
    };

    let lookup_state = Arc::clone(state);
    let provider_lookup: crate::proxy::handler::ProviderLookup = Arc::new(move |id: &str| {
        let cfg = lookup_state.config.read().unwrap_or_else(|e| e.into_inner());
        cfg.providers.iter().find(|p| p.id == id).cloned()
    });

    let emit_app = app.clone();
    let on_recorded: crate::proxy::OnRequestRecorded = Arc::new(move |record| {
        let _ = emit_app.emit("request-recorded", record);
    });

    let ctx = Arc::new(crate::proxy::ProxyContext::new(
        Arc::clone(&state.storage),
        provider_lookup,
        state.pricing_path.clone(),
        Some(on_recorded),
    ));

    let status = proxy_manager.restart(enabled, port, ctx).await;
    {
        let mut current = state.proxy_status.write().unwrap_or_else(|e| e.into_inner());
        *current = status.clone();
    }
    status
}

#[tauri::command]
pub fn get_proxy_status(state: State<'_, Arc<AppState>>) -> Result<ProxyStatus, String> {
    let status = state.proxy_status.read().unwrap_or_else(|e| e.into_inner());
    Ok(status.clone())
}

#[tauri::command]
pub async fn restart_proxy(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    proxy_manager: State<'_, Arc<crate::proxy::ProxyManager>>,
) -> Result<ProxyStatus, String> {
    let status = restart_proxy_internal(&app, &state, &proxy_manager).await;
    let _ = app.emit("proxy-status", &status);
    Ok(status)
}

// ========== Balances ==========

#[tauri::command]
pub fn set_balance_key(provider_id: String, key: String) -> Result<(), String> {
    crate::secrets::set_balance_key(&provider_id, &key)
}

#[tauri::command]
pub fn clear_balance_key(provider_id: String) -> Result<(), String> {
    crate::secrets::clear_balance_key(&provider_id)
}

#[tauri::command]
pub fn get_balances(state: State<'_, Arc<AppState>>) -> Result<Vec<BalanceSnapshot>, String> {
    state.storage.get_latest_balances()
}

#[tauri::command]
pub async fn refresh_balances(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<BalanceSnapshot>, String> {
    crate::balance::scheduler::refresh_all_balances(&state, Some(&app)).await
}

// ========== Pricing Overrides ==========

#[tauri::command]
pub fn get_pricing(state: State<'_, Arc<AppState>>) -> Result<PricingTableDto, String> {
    if state.pricing_path.exists() {
        return load_pricing_from_disk(&state.pricing_path);
    }
    let table = tm_core::default_pricing_table()
        .map_err(|e| format!("Failed to load built-in pricing table: {e}"))?;
    Ok(PricingTableDto {
        updated_at: table.updated_at,
        rules: table
            .rules
            .into_iter()
            .map(|r| PricingRuleDto {
                provider: r.provider,
                pattern: r.pattern,
                currency: r.currency,
                input: r.input,
                input_cache_hit: r.input_cache_hit,
                cache_write: r.cache_write,
                output: r.output,
                source_url: r.source_url,
                updated_at: r.updated_at,
                note: r.note,
            })
            .collect(),
    })
}

#[tauri::command]
pub fn save_pricing(
    state: State<'_, Arc<AppState>>,
    mut pricing: PricingTableDto,
) -> Result<PricingTableDto, String> {
    if pricing.updated_at.trim().is_empty() {
        pricing.updated_at = chrono::Local::now().format("%Y-%m-%d").to_string();
    }
    save_pricing_to_disk(&pricing, &state.pricing_path)?;
    Ok(pricing)
}

// ========== Autostart (tauri-plugin-autostart) ==========

#[tauri::command]
pub fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("Failed to read autostart status: {e}"))
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("Failed to enable autostart: {e}"))?;
    } else {
        manager
            .disable()
            .map_err(|e| format!("Failed to disable autostart: {e}"))?;
    }
    manager
        .is_enabled()
        .map_err(|e| format!("Failed to read autostart status: {e}"))
}
