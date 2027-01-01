use serde_json::Value;

pub const UNSUPPORTED_BALANCE_MSG: &str = "该厂商未提供余额接口";

pub const SUPPORTED_ADAPTERS: &[&str] = &["deepseek", "kimi", "siliconflow", "openrouter"];

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedBalance {
    pub currency: String,
    pub balance: f64,
    pub raw_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdapterEndpoint {
    pub adapter: String,
    pub url: String,
}

pub fn normalize_adapter(adapter: &str) -> String {
    adapter.trim().to_ascii_lowercase()
}

pub fn is_supported_adapter(adapter: &str) -> bool {
    let norm = normalize_adapter(adapter);
    SUPPORTED_ADAPTERS.contains(&norm.as_str())
}

/// Resolve the official read-only balance endpoint URL for an adapter,
/// with an optional base URL override for testing against mock servers.
pub fn adapter_endpoint_with_base(
    adapter: &str,
    base_url_override: Option<&str>,
) -> Result<AdapterEndpoint, String> {
    let norm = normalize_adapter(adapter);
    let override_base = base_url_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/'));

    let (default_base, path) = match norm.as_str() {
        "deepseek" => ("https://api.deepseek.com", "/user/balance"),
        "kimi" => ("https://api.moonshot.cn", "/v1/users/me/balance"),
        "siliconflow" => ("https://api.siliconflow.cn", "/v1/user/info"),
        "openrouter" => ("https://openrouter.ai", "/api/v1/credits"),
        _ => return Err(UNSUPPORTED_BALANCE_MSG.to_string()),
    };

    let base = override_base.unwrap_or(default_base);
    Ok(AdapterEndpoint {
        adapter: norm,
        url: format!("{base}{path}"),
    })
}

/// Parse an upstream balance JSON body into a normalized `ParsedBalance`.
pub fn parse_balance_response(adapter: &str, body: &str) -> Result<ParsedBalance, String> {
    let norm = normalize_adapter(adapter);
    if !SUPPORTED_ADAPTERS.contains(&norm.as_str()) {
        return Err(UNSUPPORTED_BALANCE_MSG.to_string());
    }

    let value: Value = serde_json::from_str(body)
        .map_err(|e| format!("{norm} 余额响应 JSON 解析失败: {e}"))?;

    match norm.as_str() {
        "deepseek" => parse_deepseek(&value, body),
        "kimi" => parse_kimi(&value, body),
        "siliconflow" => parse_siliconflow(&value, body),
        "openrouter" => parse_openrouter(&value, body),
        _ => Err(UNSUPPORTED_BALANCE_MSG.to_string()),
    }
}

fn parse_number_value(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64().filter(|x| x.is_finite()),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                trimmed.parse::<f64>().ok().filter(|x| x.is_finite())
            }
        }
        _ => None,
    }
}

fn round_balance(val: f64) -> f64 {
    (val * 1_000_000.0).round() / 1_000_000.0
}

fn parse_deepseek(value: &Value, raw_json: &str) -> Result<ParsedBalance, String> {
    let infos = value
        .get("balance_infos")
        .and_then(Value::as_array)
        .ok_or_else(|| "deepseek 余额响应缺少 balance_infos 字段".to_string())?;

    if infos.is_empty() {
        return Err("deepseek 余额响应 balance_infos 为空".to_string());
    }

    // Prefer CNY when multiple currencies are returned; otherwise take the first valid entry.
    let selected = infos
        .iter()
        .find(|entry| {
            entry
                .get("currency")
                .and_then(Value::as_str)
                .map(|c| c.eq_ignore_ascii_case("CNY"))
                .unwrap_or(false)
        })
        .unwrap_or(&infos[0]);

    let currency = selected
        .get("currency")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CNY")
        .to_ascii_uppercase();

    let balance = selected
        .get("total_balance")
        .and_then(parse_number_value)
        .ok_or_else(|| "deepseek 余额响应缺少有效的 total_balance".to_string())?;

    Ok(ParsedBalance {
        currency,
        balance: round_balance(balance),
        raw_json: raw_json.to_string(),
    })
}

fn parse_kimi(value: &Value, raw_json: &str) -> Result<ParsedBalance, String> {
    if value.get("status").and_then(Value::as_bool) == Some(false) {
        let msg = value
            .get("msg")
            .or_else(|| value.get("message"))
            .or_else(|| value.get("scode"))
            .and_then(Value::as_str)
            .unwrap_or("status=false");
        return Err(format!("kimi 余额接口返回错误: {msg}"));
    }

    let balance = value
        .get("data")
        .and_then(|d| d.get("available_balance"))
        .and_then(parse_number_value)
        .ok_or_else(|| "kimi 余额响应缺少有效的 data.available_balance".to_string())?;

    Ok(ParsedBalance {
        currency: "CNY".to_string(),
        balance: round_balance(balance),
        raw_json: raw_json.to_string(),
    })
}

fn parse_siliconflow(value: &Value, raw_json: &str) -> Result<ParsedBalance, String> {
    if value.get("status").and_then(Value::as_bool) == Some(false) {
        let msg = value
            .get("message")
            .or_else(|| value.get("msg"))
            .and_then(Value::as_str)
            .unwrap_or("status=false");
        return Err(format!("siliconflow 余额接口返回错误: {msg}"));
    }

    let data = value
        .get("data")
        .ok_or_else(|| "siliconflow 余额响应缺少 data 字段".to_string())?;

    let balance = data
        .get("totalBalance")
        .and_then(parse_number_value)
        .or_else(|| data.get("balance").and_then(parse_number_value))
        .ok_or_else(|| "siliconflow 余额响应缺少有效的 data.totalBalance / data.balance".to_string())?;

    Ok(ParsedBalance {
        currency: "CNY".to_string(),
        balance: round_balance(balance),
        raw_json: raw_json.to_string(),
    })
}

fn parse_openrouter(value: &Value, raw_json: &str) -> Result<ParsedBalance, String> {
    if let Some(err_obj) = value.get("error") {
        let msg = err_obj
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("upstream error");
        return Err(format!("openrouter 余额接口返回错误: {msg}"));
    }

    let data = value
        .get("data")
        .ok_or_else(|| "openrouter 余额响应缺少 data 字段".to_string())?;

    let total_credits = data
        .get("total_credits")
        .and_then(parse_number_value)
        .ok_or_else(|| "openrouter 余额响应缺少有效的 data.total_credits".to_string())?;

    let total_usage = data
        .get("total_usage")
        .and_then(parse_number_value)
        .ok_or_else(|| "openrouter 余额响应缺少有效的 data.total_usage".to_string())?;

    Ok(ParsedBalance {
        currency: "USD".to_string(),
        balance: round_balance(total_credits - total_usage),
        raw_json: raw_json.to_string(),
    })
}

fn sanitize_secret(text: &str, api_key: &str) -> String {
    if api_key.is_empty() {
        text.to_string()
    } else {
        text.replace(api_key, "[REDACTED]")
    }
}

fn truncate_snippet(text: &str, max_chars: usize) -> String {
    let single_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut iter = single_line.chars();
    let snippet: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{snippet}...")
    } else {
        snippet
    }
}

/// Fetch balance from the official read-only adapter endpoint.
/// Never logs or persists `api_key`.
#[allow(dead_code)]
pub async fn fetch_balance(
    client: &reqwest::Client,
    adapter: &str,
    api_key: &str,
) -> Result<ParsedBalance, String> {
    fetch_balance_with_base(client, adapter, api_key, None).await
}

/// Fetch balance with an optional base URL override (used in tests against mock servers).
pub async fn fetch_balance_with_base(
    client: &reqwest::Client,
    adapter: &str,
    api_key: &str,
    base_url_override: Option<&str>,
) -> Result<ParsedBalance, String> {
    let endpoint = adapter_endpoint_with_base(adapter, base_url_override)?;
    let response = client
        .get(&endpoint.url)
        .bearer_auth(api_key)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| {
            format!(
                "{} 余额请求失败: {}",
                endpoint.adapter,
                sanitize_secret(&e.to_string(), api_key)
            )
        })?;

    let status = response.status();
    let body = response.text().await.map_err(|e| {
        format!(
            "{} 余额响应读取失败: {}",
            endpoint.adapter,
            sanitize_secret(&e.to_string(), api_key)
        )
    })?;
    let safe_body = sanitize_secret(&body, api_key);

    if !status.is_success() {
        let snippet = truncate_snippet(&safe_body, 200);
        return if snippet.is_empty() {
            Err(format!("HTTP {}", status.as_u16()))
        } else {
            Err(format!("HTTP {}: {}", status.as_u16(), snippet))
        };
    }

    parse_balance_response(&endpoint.adapter, &safe_body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deepseek_multi_currency_prefers_cny() {
        let body = r#"{
            "is_available": true,
            "balance_infos": [
                {"currency": "USD", "total_balance": "12.50", "granted_balance": "0.00", "topped_up_balance": "12.50"},
                {"currency": "CNY", "total_balance": "88.75", "granted_balance": "10.00", "topped_up_balance": "78.75"}
            ]
        }"#;
        let parsed = parse_balance_response("deepseek", body).unwrap();
        assert_eq!(parsed.currency, "CNY");
        assert!((parsed.balance - 88.75).abs() < 1e-6);
        assert_eq!(parsed.raw_json, body);
    }

    #[test]
    fn deepseek_single_currency_usd_and_numeric_balance() {
        let body = r#"{
            "is_available": true,
            "balance_infos": [
                {"currency": "usd", "total_balance": 5.25, "granted_balance": 0, "topped_up_balance": 5.25}
            ]
        }"#;
        let parsed = parse_balance_response("DeepSeek", body).unwrap();
        assert_eq!(parsed.currency, "USD");
        assert!((parsed.balance - 5.25).abs() < 1e-6);
    }

    #[test]
    fn kimi_parses_available_balance() {
        let body = r#"{
            "code": 0,
            "data": {
                "available_balance": 49.5,
                "voucher_balance": 15.0,
                "cash_balance": 34.5
            },
            "scode": "0x0",
            "status": true
        }"#;
        let parsed = parse_balance_response("kimi", body).unwrap();
        assert_eq!(parsed.currency, "CNY");
        assert!((parsed.balance - 49.5).abs() < 1e-6);
    }

    #[test]
    fn kimi_error_status_returns_err() {
        let body = r#"{"code": 401, "status": false, "msg": "invalid api key"}"#;
        let err = parse_balance_response("kimi", body).unwrap_err();
        assert!(err.contains("invalid api key"));
    }

    #[test]
    fn siliconflow_prefers_total_balance_and_handles_string_and_number() {
        let body_total_str = r#"{
            "code": 20000,
            "message": "OK",
            "status": true,
            "data": {"balance": "12.34", "chargeBalance": "10.00", "totalBalance": "22.34"}
        }"#;
        let parsed = parse_balance_response("siliconflow", body_total_str).unwrap();
        assert_eq!(parsed.currency, "CNY");
        assert!((parsed.balance - 22.34).abs() < 1e-6);

        let body_fallback_num = r#"{
            "code": 20000,
            "status": true,
            "data": {"balance": 7.89}
        }"#;
        let parsed2 = parse_balance_response("siliconflow", body_fallback_num).unwrap();
        assert_eq!(parsed2.currency, "CNY");
        assert!((parsed2.balance - 7.89).abs() < 1e-6);
    }

    #[test]
    fn openrouter_subtracts_usage_from_credits() {
        let body = r#"{
            "data": {
                "total_credits": 25.0,
                "total_usage": 3.45
            }
        }"#;
        let parsed = parse_balance_response("openrouter", body).unwrap();
        assert_eq!(parsed.currency, "USD");
        assert!((parsed.balance - 21.55).abs() < 1e-6);

        let body_str = r#"{"data": {"total_credits": "10.0", "total_usage": "0.3"}}"#;
        let parsed2 = parse_balance_response("openrouter", body_str).unwrap();
        assert!((parsed2.balance - 9.7).abs() < 1e-6);
    }

    #[test]
    fn unsupported_and_malformed_payloads() {
        let err = parse_balance_response("openai", "{}").unwrap_err();
        assert_eq!(err, UNSUPPORTED_BALANCE_MSG);

        let err2 = adapter_endpoint_with_base("anthropic", None).unwrap_err();
        assert_eq!(err2, UNSUPPORTED_BALANCE_MSG);

        assert!(parse_balance_response("deepseek", "not json").is_err());
        assert!(parse_balance_response("deepseek", r#"{"balance_infos":[]}"#).is_err());
        assert!(parse_balance_response("kimi", r#"{"status":true,"data":{}}"#).is_err());
        assert!(parse_balance_response("siliconflow", r#"{"status":true,"data":{}}"#).is_err());
        assert!(parse_balance_response("openrouter", r#"{"data":{"total_credits":10}}"#).is_err());
        assert!(parse_balance_response(
            "openrouter",
            r#"{"error":{"message":"Only management keys allowed"}}"#
        )
        .unwrap_err()
        .contains("management keys"));
    }

    #[test]
    fn endpoint_override_strips_trailing_slash() {
        let ep = adapter_endpoint_with_base("deepseek", Some("http://127.0.0.1:9999/")).unwrap();
        assert_eq!(ep.url, "http://127.0.0.1:9999/user/balance");

        let ep2 = adapter_endpoint_with_base("kimi", None).unwrap();
        assert_eq!(ep2.url, "https://api.moonshot.cn/v1/users/me/balance");

        let ep3 = adapter_endpoint_with_base("siliconflow", None).unwrap();
        assert_eq!(ep3.url, "https://api.siliconflow.cn/v1/user/info");

        let ep4 = adapter_endpoint_with_base("openrouter", None).unwrap();
        assert_eq!(ep4.url, "https://openrouter.ai/api/v1/credits");
    }

    #[test]
    fn sanitize_secret_redacts_echoed_key() {
        let key = "sk-secret-abc123";
        let sanitized = sanitize_secret("invalid token sk-secret-abc123 provided", key);
        assert!(!sanitized.contains(key));
        assert!(sanitized.contains("[REDACTED]"));
    }
}
