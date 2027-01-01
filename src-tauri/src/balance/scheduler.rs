use crate::balance::adapters;
use crate::models::{AppState, BalanceSnapshot, NewBalanceSnapshot};
use crate::secrets::{self, KeyringSecretStore, SecretStore};
use chrono::Utc;
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const BALANCES_UPDATED_EVENT: &str = "balances-updated";
pub const MIN_REFRESH_MINUTES: u32 = 1;
const INITIAL_DELAY_SECS: u64 = 5;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRefreshError {
    pub provider_id: String,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct RefreshReport {
    pub snapshots: Vec<BalanceSnapshot>,
    pub errors: Vec<ProviderRefreshError>,
    pub unsupported: Vec<String>,
}

pub fn effective_refresh_minutes(configured: u32) -> u32 {
    configured.max(MIN_REFRESH_MINUTES)
}

pub fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .user_agent("TokenMeter/0.2")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

pub fn format_refresh_errors(errors: &[ProviderRefreshError]) -> String {
    errors
        .iter()
        .map(|e| format!("{}: {}", e.provider_id, e.message))
        .collect::<Vec<_>>()
        .join("; ")
}

/// Refresh balances for all configured providers that have a supported `balanceAdapter`
/// and a stored key, persisting snapshots and optionally emitting `balances-updated`.
/// Per-provider failures are collected cleanly without aborting other providers.
pub async fn refresh_all_balances_with(
    state: &AppState,
    client: &reqwest::Client,
    store: &dyn SecretStore,
    app: Option<&AppHandle>,
    base_url_override: Option<&str>,
) -> Result<RefreshReport, String> {
    let providers = {
        let cfg = state.config.read().unwrap_or_else(|e| e.into_inner());
        cfg.providers.clone()
    };

    let mut errors = Vec::new();
    let mut unsupported = Vec::new();

    for provider in providers {
        let adapter = match provider
            .balance_adapter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(a) => a,
            None => {
                unsupported.push(provider.id);
                continue;
            }
        };

        if !adapters::is_supported_adapter(adapter) {
            log::debug!(
                "Skipping balance refresh for {}: unsupported adapter '{}'",
                provider.id,
                adapter
            );
            unsupported.push(provider.id);
            continue;
        }

        let api_key = match secrets::get_balance_key_with(store, &provider.id) {
            Ok(Some(key)) => key,
            Ok(None) => continue,
            Err(e) => {
                log::warn!("Failed to read balance key for {}: {e}", provider.id);
                errors.push(ProviderRefreshError {
                    provider_id: provider.id,
                    message: e,
                });
                continue;
            }
        };

        match adapters::fetch_balance_with_base(client, adapter, &api_key, base_url_override).await {
            Ok(parsed) => {
                let snap = NewBalanceSnapshot {
                    ts: Utc::now().timestamp(),
                    provider_id: provider.id.clone(),
                    currency: parsed.currency,
                    balance: parsed.balance,
                    raw_json: parsed.raw_json,
                };
                if let Err(e) = state.storage.insert_balance_snapshot(&snap) {
                    log::warn!("Failed to persist balance snapshot for {}: {e}", provider.id);
                    errors.push(ProviderRefreshError {
                        provider_id: provider.id,
                        message: e,
                    });
                }
            }
            Err(e) => {
                log::warn!("Balance refresh failed for {}: {e}", provider.id);
                errors.push(ProviderRefreshError {
                    provider_id: provider.id,
                    message: e,
                });
            }
        }
    }

    let snapshots = state.storage.get_latest_balances()?;

    if let Some(handle) = app {
        if let Err(e) = handle.emit(BALANCES_UPDATED_EVENT, &snapshots) {
            log::warn!("Failed to emit {BALANCES_UPDATED_EVENT} event: {e}");
        }
    }

    Ok(RefreshReport {
        snapshots,
        errors,
        unsupported,
    })
}

/// Public entry point used by commands and callers that want `Result<Vec<BalanceSnapshot>, String>`.
/// Emits `balances-updated` with all successfully persisted snapshots even when some providers fail.
pub async fn refresh_all_balances(
    state: &AppState,
    app: Option<&AppHandle>,
) -> Result<Vec<BalanceSnapshot>, String> {
    let client = build_http_client();
    let report = refresh_all_balances_with(state, &client, &KeyringSecretStore, app, None).await?;
    if !report.errors.is_empty() {
        return Err(format_refresh_errors(&report.errors));
    }
    Ok(report.snapshots)
}

/// Spawn the background periodic balance refresh task on startup.
/// Reads `config.balance_refresh_minutes` on every cycle (clamped to >= 1 minute).
pub fn spawn_balance_scheduler(state: Arc<AppState>, app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = build_http_client();

        tokio::time::sleep(Duration::from_secs(INITIAL_DELAY_SECS)).await;

        loop {
            match refresh_all_balances_with(&state, &client, &KeyringSecretStore, Some(&app), None)
                .await
            {
                Ok(report) => {
                    if !report.errors.is_empty() {
                        log::warn!(
                            "Periodic balance refresh completed with errors: {}",
                            format_refresh_errors(&report.errors)
                        );
                    } else {
                        log::debug!(
                            "Periodic balance refresh completed ({} snapshots, {} unsupported)",
                            report.snapshots.len(),
                            report.unsupported.len()
                        );
                    }
                }
                Err(e) => log::warn!("Periodic balance refresh failed: {e}"),
            }

            let minutes = {
                let cfg = state.config.read().unwrap_or_else(|e| e.into_inner());
                effective_refresh_minutes(cfg.balance_refresh_minutes)
            };
            tokio::time::sleep(Duration::from_secs(minutes as u64 * 60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AppConfig, ProviderConfig, ProxyStatus};
    use crate::storage::Storage;
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::{Mutex, RwLock};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Default)]
    struct TestSecretStore {
        entries: Mutex<HashMap<(String, String), String>>,
    }

    impl SecretStore for TestSecretStore {
        fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
            self.entries
                .lock()
                .unwrap()
                .insert((service.to_string(), account.to_string()), secret.to_string());
            Ok(())
        }

        fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
            Ok(self
                .entries
                .lock()
                .unwrap()
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }

        fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
            self.entries
                .lock()
                .unwrap()
                .remove(&(service.to_string(), account.to_string()));
            Ok(())
        }
    }

    fn temp_state(providers: Vec<ProviderConfig>) -> (AppState, PathBuf) {
        let db_path = std::env::temp_dir().join(format!(
            "tokenmeter_bal_test_{}_{}.db",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let storage = Arc::new(Storage::new(db_path.clone()).expect("open temp db"));
        let config = AppConfig {
            providers,
            ..Default::default()
        };
        let state = AppState {
            config: RwLock::new(config),
            storage,
            config_path: db_path.with_extension("json"),
            pricing_path: db_path.with_extension("pricing.json"),
            proxy_status: RwLock::new(ProxyStatus {
                running: false,
                port: 17321,
                error: None,
            }),
        };
        (state, db_path)
    }

    async fn spawn_mock_balance_server() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let path = req
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("/");

                    let (status, body) = match path {
                        "/user/balance" => (
                            "200 OK",
                            r#"{"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"42.50"}]}"#,
                        ),
                        "/v1/users/me/balance" => (
                            "401 Unauthorized",
                            r#"{"code":401,"status":false,"msg":"bad key"}"#,
                        ),
                        _ => ("404 Not Found", r#"{"error":"not found"}"#),
                    };

                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });

        format!("http://{addr}")
    }

    #[test]
    fn refresh_interval_clamped_to_at_least_one_minute() {
        assert_eq!(effective_refresh_minutes(0), 1);
        assert_eq!(effective_refresh_minutes(1), 1);
        assert_eq!(effective_refresh_minutes(15), 15);
    }

    #[tokio::test]
    async fn refresh_all_balances_persists_success_and_reports_errors_without_aborting() {
        let base_url = spawn_mock_balance_server().await;
        let providers = vec![
            ProviderConfig {
                id: "deepseek".into(),
                name: "DeepSeek".into(),
                base_url: "https://api.deepseek.com".into(),
                protocol: "openai_chat".into(),
                currency: "CNY".into(),
                inject_stream_usage: true,
                balance_adapter: Some("deepseek".into()),
            },
            ProviderConfig {
                id: "kimi".into(),
                name: "Kimi".into(),
                base_url: "https://api.moonshot.cn/v1".into(),
                protocol: "openai_chat".into(),
                currency: "CNY".into(),
                inject_stream_usage: true,
                balance_adapter: Some("kimi".into()),
            },
            ProviderConfig {
                id: "openai".into(),
                name: "OpenAI".into(),
                base_url: "https://api.openai.com/v1".into(),
                protocol: "openai_chat".into(),
                currency: "USD".into(),
                inject_stream_usage: true,
                balance_adapter: None,
            },
            ProviderConfig {
                id: "siliconflow".into(),
                name: "SiliconFlow".into(),
                base_url: "https://api.siliconflow.cn/v1".into(),
                protocol: "openai_chat".into(),
                currency: "CNY".into(),
                inject_stream_usage: true,
                balance_adapter: Some("siliconflow".into()),
            },
        ];

        let (state, db_path) = temp_state(providers);
        let store = TestSecretStore::default();
        secrets::set_balance_key_with(&store, "deepseek", "sk-ds-test").unwrap();
        secrets::set_balance_key_with(&store, "kimi", "sk-kimi-bad").unwrap();
        // siliconflow intentionally has no stored key.

        let client = build_http_client();
        let report =
            refresh_all_balances_with(&state, &client, &store, None, Some(&base_url))
                .await
                .expect("refresh report");

        assert_eq!(report.snapshots.len(), 1);
        assert_eq!(report.snapshots[0].provider_id, "deepseek");
        assert_eq!(report.snapshots[0].currency, "CNY");
        assert!((report.snapshots[0].balance - 42.5).abs() < 1e-6);

        assert_eq!(report.errors.len(), 1);
        assert_eq!(report.errors[0].provider_id, "kimi");
        assert!(report.errors[0].message.contains("HTTP 401"));
        assert!(!report.errors[0].message.contains("sk-kimi-bad"));

        assert_eq!(report.unsupported, vec!["openai".to_string()]);

        drop(state);
        let _ = std::fs::remove_file(db_path);
    }
}
