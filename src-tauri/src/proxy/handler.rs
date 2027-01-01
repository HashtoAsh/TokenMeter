use crate::models::{NewRequestRecord, ProviderConfig, RequestRecord};
use crate::proxy::headers::{
    copy_request_headers, copy_response_headers, extract_api_key_mask, inspect_and_prepare_body,
};
use crate::storage::Storage;
use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::stream;
use serde_json::json;
use std::path::{Path as FsPath, PathBuf};
use std::str::FromStr;
use std::sync::{Arc, RwLock};
use std::time::{Instant, SystemTime};
use tm_core::{
    default_pricing_table, parse_json_response, PricingTable, Protocol, Usage, UsageAccumulator,
};

/// Callback invoked after a proxied request record is inserted into SQLite.
pub type OnRequestRecorded = Arc<dyn Fn(&RequestRecord) + Send + Sync>;

/// Lookup callback returning a configured provider by ID.
pub type ProviderLookup = Arc<dyn Fn(&str) -> Option<ProviderConfig> + Send + Sync>;

struct CachedPricing {
    override_mtime: Option<SystemTime>,
    overrides: Option<PricingTable>,
    defaults: PricingTable,
}

/// Shared runtime dependencies for the local proxy router.
pub struct ProxyContext {
    pub client: reqwest::Client,
    pub storage: Arc<Storage>,
    pub provider_lookup: ProviderLookup,
    pub pricing_path: PathBuf,
    pub on_recorded: Option<OnRequestRecorded>,
    pricing_cache: RwLock<CachedPricing>,
}

impl ProxyContext {
    pub fn new(
        storage: Arc<Storage>,
        provider_lookup: ProviderLookup,
        pricing_path: PathBuf,
        on_recorded: Option<OnRequestRecorded>,
    ) -> Self {
        let defaults = default_pricing_table().unwrap_or_default();
        let client = reqwest::Client::builder()
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            storage,
            provider_lookup,
            pricing_path,
            on_recorded,
            pricing_cache: RwLock::new(CachedPricing {
                override_mtime: None,
                overrides: None,
                defaults,
            }),
        }
    }

    pub fn calculate_cost(
        &self,
        provider_id: &str,
        model: &str,
        usage: &Usage,
        fallback_currency: &str,
    ) -> (f64, String) {
        self.refresh_pricing_overrides_if_needed();
        let cache = self.pricing_cache.read().unwrap_or_else(|e| e.into_inner());
        resolve_cost_from_tables(
            cache.overrides.as_ref(),
            &cache.defaults,
            provider_id,
            model,
            usage,
            fallback_currency,
        )
    }

    fn refresh_pricing_overrides_if_needed(&self) {
        let current_mtime = std::fs::metadata(&self.pricing_path)
            .ok()
            .and_then(|m| m.modified().ok());

        let needs_reload = {
            let cache = self.pricing_cache.read().unwrap_or_else(|e| e.into_inner());
            cache.override_mtime != current_mtime
                || (current_mtime.is_some() && cache.overrides.is_none())
                || (current_mtime.is_none() && cache.overrides.is_some())
        };

        if !needs_reload {
            return;
        }

        let loaded = if current_mtime.is_some() {
            load_pricing_overrides(&self.pricing_path)
        } else {
            None
        };

        let mut cache = self.pricing_cache.write().unwrap_or_else(|e| e.into_inner());
        cache.override_mtime = current_mtime;
        cache.overrides = loaded;
    }

    pub fn record_request(&self, rec: NewRequestRecord) {
        match self.storage.insert_request(&rec) {
            Ok(saved) => {
                if let Some(cb) = &self.on_recorded {
                    cb(&saved);
                }
            }
            Err(e) => {
                log::error!("Proxy failed to persist request record: {e}");
            }
        }
    }
}

fn load_pricing_overrides(path: &FsPath) -> Option<PricingTable> {
    let text = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str::<PricingTable>(&text) {
        Ok(table) => Some(table),
        Err(e) => {
            log::warn!(
                "Failed to parse pricing overrides {}: {e}",
                path.display()
            );
            None
        }
    }
}

fn resolve_cost_from_tables(
    overrides: Option<&PricingTable>,
    defaults: &PricingTable,
    provider_id: &str,
    model: &str,
    usage: &Usage,
    fallback_currency: &str,
) -> (f64, String) {
    if !model.is_empty() {
        if let Some(ov) = overrides {
            if let Some(rule) = ov.match_rule(Some(provider_id), model) {
                return match rule.calculate_cost(usage) {
                    Some(cost) => (cost, rule.currency.clone()),
                    None => (0.0, rule.currency.clone()),
                };
            }
        }
        if let Some(est) = defaults.calculate_cost(Some(provider_id), model, usage) {
            return (est.cost, est.currency);
        }
        if let Some(rule) = defaults.match_rule(Some(provider_id), model) {
            return (0.0, rule.currency.clone());
        }
    }
    (0.0, fallback_currency.to_string())
}

/// Convenience helper for callers/tests to calculate cost from disk overrides + embedded defaults.
#[allow(dead_code)]
pub fn load_effective_pricing_and_cost(
    pricing_path: &FsPath,
    provider_id: &str,
    model: &str,
    usage: &Usage,
    fallback_currency: &str,
) -> (f64, String) {
    let overrides = load_pricing_overrides(pricing_path);
    let defaults = default_pricing_table().unwrap_or_default();
    resolve_cost_from_tables(
        overrides.as_ref(),
        &defaults,
        provider_id,
        model,
        usage,
        fallback_currency,
    )
}

/// Build the upstream target URL by joining `base_url` and `rest` and preserving `query` verbatim.
pub fn build_upstream_url(base_url: &str, rest: &str, query: Option<&str>) -> String {
    let base = base_url.trim_end_matches('/');
    let path = rest.trim_start_matches('/');
    let mut url = if path.is_empty() {
        base.to_string()
    } else {
        format!("{base}/{path}")
    };
    if let Some(q) = query.filter(|s| !s.is_empty()) {
        url.push('?');
        url.push_str(q);
    }
    url
}

/// Extract model name from Gemini endpoint paths such as
/// `v1beta/models/gemini-2.5-flash:streamGenerateContent`.
pub fn extract_gemini_model_from_path(rest: &str) -> Option<String> {
    let marker = "models/";
    let idx = rest.find(marker)?;
    let after = &rest[idx + marker.len()..];
    let model = after.split([':', '/', '?']).next()?;
    if model.is_empty() {
        None
    } else {
        Some(model.to_string())
    }
}

fn json_error_response(status: StatusCode, err_type: &str, message: impl Into<String>) -> Response {
    let payload = json!({
        "error": {
            "type": err_type,
            "message": message.into(),
        }
    });
    (status, Json(payload)).into_response()
}

fn extract_error_summary(status: u16, body: &[u8]) -> String {
    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(body) {
        if let Some(msg) = val
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|m| m.as_str())
        {
            return truncate_chars(msg, 500);
        }
        if let Some(msg) = val.get("message").and_then(|m| m.as_str()) {
            return truncate_chars(msg, 500);
        }
    }
    let text = String::from_utf8_lossy(body);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        format!("Upstream returned HTTP {status}")
    } else {
        truncate_chars(trimmed, 500)
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push('…');
        out
    }
}

/// Handler for `/{tool}/{provider}` (empty rest path).
pub async fn proxy_handler_no_rest(
    State(ctx): State<Arc<ProxyContext>>,
    Path((tool, provider_id)): Path<(String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    handle_proxy_request(ctx, tool, provider_id, String::new(), method, uri, headers, body).await
}

/// Handler for `/{tool}/{provider}/*rest`.
pub async fn proxy_handler(
    State(ctx): State<Arc<ProxyContext>>,
    Path((tool, provider_id, rest)): Path<(String, String, String)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    handle_proxy_request(ctx, tool, provider_id, rest, method, uri, headers, body).await
}

async fn handle_proxy_request(
    ctx: Arc<ProxyContext>,
    tool: String,
    provider_id: String,
    rest: String,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let Some(provider) = (ctx.provider_lookup)(&provider_id) else {
        return json_error_response(
            StatusCode::NOT_FOUND,
            "provider_not_found",
            format!("Provider '{provider_id}' is not configured in TokenMeter"),
        );
    };

    let protocol = Protocol::from_str(&provider.protocol).unwrap_or(Protocol::OpenaiChat);
    let query = uri.query();
    let key_mask = extract_api_key_mask(&headers, query);
    let upstream_url = build_upstream_url(&provider.base_url, &rest, query);

    let req_bytes = match axum::body::to_bytes(body, 64 * 1024 * 1024).await {
        Ok(b) => b,
        Err(e) => {
            return json_error_response(
                StatusCode::BAD_REQUEST,
                "invalid_request_body",
                format!("Failed to read request body: {e}"),
            );
        }
    };

    let prepared = inspect_and_prepare_body(&req_bytes, protocol, provider.inject_stream_usage);
    let path_model = if protocol == Protocol::Gemini {
        extract_gemini_model_from_path(&rest)
    } else {
        None
    };
    let request_model = prepared.model.or(path_model);
    let is_stream_req = prepared.is_stream
        || (protocol == Protocol::Gemini && rest.contains("streamGenerateContent"));

    let upstream_headers = copy_request_headers(&headers, prepared.rewritten);
    let req_method = match reqwest::Method::from_bytes(method.as_str().as_bytes()) {
        Ok(m) => m,
        Err(e) => {
            return json_error_response(
                StatusCode::BAD_REQUEST,
                "invalid_method",
                format!("Unsupported HTTP method: {e}"),
            );
        }
    };

    let start = Instant::now();
    let ts = chrono::Utc::now().timestamp();

    let mut req_builder = ctx
        .client
        .request(req_method, &upstream_url)
        .headers(upstream_headers);
    if !prepared.body.is_empty() {
        req_builder = req_builder.body(prepared.body);
    }

    let upstream_resp = match req_builder.send().await {
        Ok(resp) => resp,
        Err(e) => {
            let err_msg = e.to_string();
            ctx.record_request(NewRequestRecord {
                ts,
                tool,
                provider_id: provider.id,
                model: request_model.unwrap_or_default(),
                key_mask,
                protocol: protocol.as_str().to_string(),
                stream: is_stream_req,
                status: StatusCode::BAD_GATEWAY.as_u16() as i32,
                latency_ms: start.elapsed().as_millis() as i64,
                input: 0,
                cached_input: 0,
                cache_write: 0,
                output: 0,
                reasoning: 0,
                cost: 0.0,
                currency: provider.currency,
                error: Some(truncate_chars(&err_msg, 500)),
            });
            return json_error_response(
                StatusCode::BAD_GATEWAY,
                "proxy_upstream_error",
                format!("Failed to reach upstream provider: {err_msg}"),
            );
        }
    };

    let status_u16 = upstream_resp.status().as_u16();
    let status = StatusCode::from_u16(status_u16).unwrap_or(StatusCode::BAD_GATEWAY);
    let resp_headers = copy_response_headers(upstream_resp.headers());

    let content_type = upstream_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let is_sse = content_type.contains("text/event-stream");
    let should_stream = status.is_success() && (is_sse || (is_stream_req && !content_type.contains("application/json")));

    if should_stream {
        let mut response = Response::new(build_streaming_body(
            ctx,
            upstream_resp,
            StreamMeta {
                ts,
                start,
                tool,
                provider_id: provider.id,
                provider_currency: provider.currency,
                request_model,
                key_mask,
                protocol,
                status: status_u16 as i32,
            },
        ));
        *response.status_mut() = status;
        *response.headers_mut() = resp_headers;
        return response;
    }

    let body_bytes = match upstream_resp.bytes().await {
        Ok(b) => b,
        Err(e) => {
            let err_msg = e.to_string();
            ctx.record_request(NewRequestRecord {
                ts,
                tool,
                provider_id: provider.id,
                model: request_model.unwrap_or_default(),
                key_mask,
                protocol: protocol.as_str().to_string(),
                stream: is_stream_req,
                status: status_u16 as i32,
                latency_ms: start.elapsed().as_millis() as i64,
                input: 0,
                cached_input: 0,
                cache_write: 0,
                output: 0,
                reasoning: 0,
                cost: 0.0,
                currency: provider.currency,
                error: Some(truncate_chars(&err_msg, 500)),
            });
            return json_error_response(
                StatusCode::BAD_GATEWAY,
                "proxy_upstream_read_error",
                format!("Failed to read upstream response: {err_msg}"),
            );
        }
    };

    let (model, usage, error) = if status.is_success() {
        let parsed = parse_json_response(protocol, &body_bytes);
        let model = parsed.model.or(request_model).unwrap_or_default();
        (model, parsed.usage.unwrap_or_default(), None)
    } else {
        (
            request_model.unwrap_or_default(),
            Usage::default(),
            Some(extract_error_summary(status_u16, &body_bytes)),
        )
    };

    let (cost, currency) = if error.is_none() && !usage.is_zero() {
        ctx.calculate_cost(&provider.id, &model, &usage, &provider.currency)
    } else {
        (0.0, provider.currency.clone())
    };

    ctx.record_request(NewRequestRecord {
        ts,
        tool,
        provider_id: provider.id,
        model,
        key_mask,
        protocol: protocol.as_str().to_string(),
        stream: is_stream_req,
        status: status_u16 as i32,
        latency_ms: start.elapsed().as_millis() as i64,
        input: usage.input,
        cached_input: usage.cached_input,
        cache_write: usage.cache_write,
        output: usage.output,
        reasoning: usage.reasoning,
        cost,
        currency,
        error,
    });

    let mut response = Response::new(Body::from(body_bytes));
    *response.status_mut() = status;
    *response.headers_mut() = resp_headers;
    if !response.headers().contains_key("content-type") && !content_type.is_empty() {
        if let Ok(hv) = HeaderValue::from_str(&content_type) {
            response.headers_mut().insert("content-type", hv);
        }
    }
    response
}

struct StreamMeta {
    ts: i64,
    start: Instant,
    tool: String,
    provider_id: String,
    provider_currency: String,
    request_model: Option<String>,
    key_mask: String,
    protocol: Protocol,
    status: i32,
}

struct StreamRecorder {
    ctx: Arc<ProxyContext>,
    meta: Option<StreamMeta>,
    accumulator: Option<UsageAccumulator>,
    error: Option<String>,
}

impl StreamRecorder {
    fn new(ctx: Arc<ProxyContext>, meta: StreamMeta) -> Self {
        let protocol = meta.protocol;
        Self {
            ctx,
            meta: Some(meta),
            accumulator: Some(UsageAccumulator::new(protocol)),
            error: None,
        }
    }

    fn feed(&mut self, chunk: &[u8]) {
        if let Some(acc) = self.accumulator.as_mut() {
            acc.feed_bytes(chunk);
        }
    }

    fn set_error(&mut self, err: String) {
        if self.error.is_none() {
            self.error = Some(truncate_chars(&err, 500));
        }
    }

    fn finalize(&mut self) {
        let (Some(meta), Some(acc)) = (self.meta.take(), self.accumulator.take()) else {
            return;
        };

        let parsed = acc.finish();
        let model = parsed.model.or(meta.request_model).unwrap_or_default();
        let usage = parsed.usage.unwrap_or_default();
        let (cost, currency) = if !usage.is_zero() {
            self.ctx
                .calculate_cost(&meta.provider_id, &model, &usage, &meta.provider_currency)
        } else {
            (0.0, meta.provider_currency)
        };

        self.ctx.record_request(NewRequestRecord {
            ts: meta.ts,
            tool: meta.tool,
            provider_id: meta.provider_id,
            model,
            key_mask: meta.key_mask,
            protocol: meta.protocol.as_str().to_string(),
            stream: true,
            status: meta.status,
            latency_ms: meta.start.elapsed().as_millis() as i64,
            input: usage.input,
            cached_input: usage.cached_input,
            cache_write: usage.cache_write,
            output: usage.output,
            reasoning: usage.reasoning,
            cost,
            currency,
            error: self.error.take(),
        });
    }
}

impl Drop for StreamRecorder {
    fn drop(&mut self) {
        self.finalize();
    }
}

fn build_streaming_body(
    ctx: Arc<ProxyContext>,
    upstream_resp: reqwest::Response,
    meta: StreamMeta,
) -> Body {
    let recorder = StreamRecorder::new(ctx, meta);
    let upstream_stream = Box::pin(upstream_resp.bytes_stream());

    let s = stream::unfold(
        (upstream_stream, recorder),
        |(mut upstream_stream, mut recorder)| async move {
            use futures_util::StreamExt;
            match upstream_stream.next().await {
                Some(Ok(chunk)) => {
                    recorder.feed(&chunk);
                    Some((Ok::<Bytes, std::io::Error>(chunk), (upstream_stream, recorder)))
                }
                Some(Err(err)) => {
                    let msg = err.to_string();
                    recorder.set_error(msg.clone());
                    recorder.finalize();
                    Some((
                        Err::<Bytes, std::io::Error>(std::io::Error::other(msg)),
                        (upstream_stream, recorder),
                    ))
                }
                None => {
                    recorder.finalize();
                    None
                }
            }
        },
    );

    Body::from_stream(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_upstream_url_preserves_query_verbatim() {
        assert_eq!(
            build_upstream_url("https://api.deepseek.com/", "/v1/chat/completions", Some("a=1&b=2%203")),
            "https://api.deepseek.com/v1/chat/completions?a=1&b=2%203"
        );
        assert_eq!(
            build_upstream_url("https://api.openai.com/v1", "responses", None),
            "https://api.openai.com/v1/responses"
        );
        assert_eq!(
            build_upstream_url("https://api.openai.com/v1/", "", Some("key=abc")),
            "https://api.openai.com/v1?key=abc"
        );
    }

    #[test]
    fn extract_gemini_model_from_stream_path() {
        assert_eq!(
            extract_gemini_model_from_path("v1beta/models/gemini-2.5-flash:streamGenerateContent")
                .as_deref(),
            Some("gemini-2.5-flash")
        );
        assert_eq!(
            extract_gemini_model_from_path("models/gemini-2.5-pro:generateContent").as_deref(),
            Some("gemini-2.5-pro")
        );
        assert!(extract_gemini_model_from_path("v1/chat/completions").is_none());
    }

    #[test]
    fn pricing_overrides_take_precedence_over_defaults() {
        let defaults = PricingTable {
            updated_at: "2027-01-01".into(),
            rules: vec![tm_core::PricingRule {
                provider: Some("deepseek".into()),
                pattern: "deepseek-chat".into(),
                currency: "CNY".into(),
                input: Some(2.0),
                input_cache_hit: Some(0.5),
                cache_write: None,
                output: Some(8.0),
                source_url: None,
                updated_at: None,
                note: None,
            }],
        };
        let overrides = PricingTable {
            updated_at: "2027-01-02".into(),
            rules: vec![tm_core::PricingRule {
                provider: Some("deepseek".into()),
                pattern: "deepseek-chat".into(),
                currency: "USD".into(),
                input: Some(1.0),
                input_cache_hit: Some(0.1),
                cache_write: None,
                output: Some(2.0),
                source_url: None,
                updated_at: None,
                note: None,
            }],
        };
        let usage = Usage {
            input: 1_000_000,
            cached_input: 0,
            cache_write: 0,
            output: 1_000_000,
            reasoning: 0,
        };
        let (cost, currency) =
            resolve_cost_from_tables(Some(&overrides), &defaults, "deepseek", "deepseek-chat", &usage, "CNY");
        assert_eq!(currency, "USD");
        assert!((cost - 3.0).abs() < 1e-9);
    }
}
