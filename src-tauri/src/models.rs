use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

pub const CONFIG_VERSION: u32 = 2;
pub const DEFAULT_PROXY_PORT: u16 = 17321;
pub const DEFAULT_RETENTION_DAYS: u32 = 90;
pub const DEFAULT_BALANCE_REFRESH_MINUTES: u32 = 15;

pub const VALID_PROTOCOLS: &[&str] = &[
    "openai_chat",
    "openai_responses",
    "anthropic_messages",
    "gemini",
];

/// Local proxy configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    pub port: u16,
    pub enabled: bool,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            port: DEFAULT_PROXY_PORT,
            enabled: true,
        }
    }
}

/// Configured upstream provider routed through the local proxy.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub name: String,
    pub base_url: String,
    /// One of: "openai_chat" | "openai_responses" | "anthropic_messages" | "gemini"
    pub protocol: String,
    pub currency: String,
    #[serde(default = "default_true")]
    pub inject_stream_usage: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub balance_adapter: Option<String>,
}

fn default_true() -> bool {
    true
}

/// Daily budget configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily: Option<f64>,
    pub currency: String,
}

impl Default for BudgetConfig {
    fn default() -> Self {
        Self {
            daily: None,
            currency: "CNY".to_string(),
        }
    }
}

/// Config v2 stored at `<app_config_dir>/config.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default = "default_config_version")]
    pub version: u32,
    #[serde(default)]
    pub proxy: ProxyConfig,
    #[serde(default)]
    pub providers: Vec<ProviderConfig>,
    #[serde(default)]
    pub budget: BudgetConfig,
    #[serde(default = "default_retention_days")]
    pub retention_days: u32,
    #[serde(default = "default_balance_refresh_minutes")]
    pub balance_refresh_minutes: u32,
}

fn default_config_version() -> u32 {
    CONFIG_VERSION
}

fn default_retention_days() -> u32 {
    DEFAULT_RETENTION_DAYS
}

fn default_balance_refresh_minutes() -> u32 {
    DEFAULT_BALANCE_REFRESH_MINUTES
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            version: CONFIG_VERSION,
            proxy: ProxyConfig::default(),
            providers: Vec::new(),
            budget: BudgetConfig::default(),
            retention_days: DEFAULT_RETENTION_DAYS,
            balance_refresh_minutes: DEFAULT_BALANCE_REFRESH_MINUTES,
        }
    }
}

/// Provider preset returned by `list_provider_presets` (mirrors tm-core `ProviderPreset`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPresetDto {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub protocol: String,
    pub currency: String,
    #[serde(default)]
    pub inject_stream_usage: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub balance_adapter: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docs_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
}

/// Input record for inserting a proxied request into SQLite.
#[derive(Debug, Clone)]
pub struct NewRequestRecord {
    pub ts: i64,
    pub tool: String,
    pub provider_id: String,
    pub model: String,
    pub key_mask: String,
    pub protocol: String,
    pub stream: bool,
    pub status: i32,
    pub latency_ms: i64,
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
    pub cost: f64,
    pub currency: String,
    pub error: Option<String>,
}

/// Persisted request record returned by `list_requests` and emitted via `request-recorded`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRecord {
    pub id: i64,
    pub ts: i64,
    pub tool: String,
    pub provider_id: String,
    pub model: String,
    pub key_mask: String,
    pub protocol: String,
    pub stream: bool,
    pub status: i32,
    pub latency_ms: i64,
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
    pub cost: f64,
    pub currency: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Input record for inserting a balance snapshot into SQLite.
#[derive(Debug, Clone)]
pub struct NewBalanceSnapshot {
    pub ts: i64,
    pub provider_id: String,
    pub currency: String,
    pub balance: f64,
    pub raw_json: String,
}

/// Persisted balance snapshot returned by `get_balances` / `refresh_balances`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BalanceSnapshot {
    pub id: i64,
    pub ts: i64,
    pub provider_id: String,
    pub currency: String,
    pub balance: f64,
    pub raw_json: String,
}

/// Query parameters for `list_requests`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRequestsParams {
    pub limit: Option<u32>,
    /// Cursor pagination: returns records with `id < before`.
    pub before: Option<i64>,
    pub provider_id: Option<String>,
    pub tool: Option<String>,
}

/// Totals grouped strictly by currency (never adds different currencies).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrencyTotal {
    pub currency: String,
    pub cost: f64,
    pub requests: u64,
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolBreakdown {
    pub tool: String,
    pub currency: String,
    pub cost: f64,
    pub requests: u64,
    pub input: u64,
    pub output: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderBreakdown {
    pub provider_id: String,
    pub currency: String,
    pub cost: f64,
    pub requests: u64,
    pub input: u64,
    pub output: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelBreakdown {
    pub model: String,
    pub provider_id: String,
    pub currency: String,
    pub cost: f64,
    pub requests: u64,
    pub input: u64,
    pub output: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyBucket {
    pub date: String,
    pub currency: String,
    pub cost: f64,
    pub requests: u64,
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
}

/// Aggregated overview response for `get_overview(range)`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub range: String,
    pub since_ts: i64,
    pub total_requests: u64,
    pub total_errors: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_request_ts: Option<i64>,
    pub totals_by_currency: Vec<CurrencyTotal>,
    pub by_tool: Vec<ToolBreakdown>,
    pub by_provider: Vec<ProviderBreakdown>,
    pub by_model: Vec<ModelBreakdown>,
    pub daily: Vec<DailyBucket>,
}

/// Status of the local proxy server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Pricing rule entry (mirrors tm-core `PricingRule` JSON schema).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingRuleDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    pub pattern: String,
    pub currency: String,
    #[serde(default)]
    pub input: Option<f64>,
    #[serde(default, rename = "input_cache_hit")]
    pub input_cache_hit: Option<f64>,
    #[serde(default, rename = "cache_write")]
    pub cache_write: Option<f64>,
    #[serde(default)]
    pub output: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// Pricing table (mirrors tm-core `PricingTable` JSON schema).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingTableDto {
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub rules: Vec<PricingRuleDto>,
}

/// Shared application state managed by Tauri.
///
/// `Storage` wraps its SQLite connection in a `Mutex`, so `@proxy` and `@balance`
/// can clone `Arc<Storage>` directly without holding the config lock across awaits.
pub struct AppState {
    pub config: RwLock<AppConfig>,
    pub storage: Arc<crate::storage::Storage>,
    pub config_path: PathBuf,
    pub pricing_path: PathBuf,
    pub proxy_status: RwLock<ProxyStatus>,
}
