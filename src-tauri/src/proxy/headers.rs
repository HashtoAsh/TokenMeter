use axum::http::HeaderMap;
use serde_json::Value;
use std::collections::HashSet;
use tm_core::Protocol;

/// Standard RFC 7230 hop-by-hop headers (lowercase).
const HOP_BY_HOP_HEADERS: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
];

fn collect_connection_header_names<I, S>(values: I) -> HashSet<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut set = HashSet::new();
    for val in values {
        for name in val.as_ref().split(',') {
            let trimmed = name.trim().to_ascii_lowercase();
            if !trimmed.is_empty() {
                set.insert(trimmed);
            }
        }
    }
    set
}

fn is_hop_by_hop(name_lower: &str, connection_nominated: &HashSet<String>) -> bool {
    HOP_BY_HOP_HEADERS.contains(&name_lower) || connection_nominated.contains(name_lower)
}

/// Copy incoming request headers to an upstream `reqwest::header::HeaderMap`.
///
/// Strips:
/// - `host`
/// - `accept-encoding` (so upstream returns uncompressed JSON/SSE for usage parsing)
/// - hop-by-hop headers (and any headers listed in `Connection`)
/// - `content-length` when `body_rewritten` is `true`
///
/// Preserves auth headers (`authorization`, `x-api-key`, `x-goog-api-key`,
/// `anthropic-version`, etc.) verbatim.
pub fn copy_request_headers(
    incoming: &HeaderMap,
    body_rewritten: bool,
) -> reqwest::header::HeaderMap {
    let conn_nominated = collect_connection_header_names(
        incoming
            .get_all("connection")
            .iter()
            .filter_map(|v| v.to_str().ok()),
    );

    let mut out = reqwest::header::HeaderMap::new();
    for (name, value) in incoming.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if lower == "host" || lower == "accept-encoding" || is_hop_by_hop(&lower, &conn_nominated) {
            continue;
        }
        if body_rewritten && lower == "content-length" {
            continue;
        }
        if let (Ok(hname), Ok(hval)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            out.append(hname, hval);
        }
    }
    out
}

/// Copy upstream response headers to an `axum::http::HeaderMap`, stripping
/// hop-by-hop headers (and any headers listed in `Connection`).
pub fn copy_response_headers(upstream: &reqwest::header::HeaderMap) -> HeaderMap {
    let conn_nominated = collect_connection_header_names(
        upstream
            .get_all("connection")
            .iter()
            .filter_map(|v| v.to_str().ok()),
    );

    let mut out = HeaderMap::new();
    for (name, value) in upstream.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if is_hop_by_hop(&lower, &conn_nominated) {
            continue;
        }
        if let (Ok(hname), Ok(hval)) = (
            axum::http::HeaderName::from_bytes(name.as_str().as_bytes()),
            axum::http::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            out.append(hname, hval);
        }
    }
    out
}

/// Mask a raw API key to `first3…last4`.
/// Returns `""` if the key is missing or too short (<= 7 chars) so the full key is never exposed.
pub fn mask_key(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 7 {
        return String::new();
    }
    let prefix: String = chars[..3].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}…{suffix}")
}

/// Extract an API key from headers (`Authorization: Bearer`, `x-api-key`,
/// `x-goog-api-key`) or `?key=` query parameter and return its masked form.
/// Never returns the raw key.
pub fn extract_api_key_mask(headers: &HeaderMap, query: Option<&str>) -> String {
    if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        let trimmed = auth.trim();
        if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
            let masked = mask_key(&trimmed[7..]);
            if !masked.is_empty() {
                return masked;
            }
        }
    }

    for header_name in ["x-api-key", "x-goog-api-key"] {
        if let Some(val) = headers.get(header_name).and_then(|v| v.to_str().ok()) {
            let masked = mask_key(val);
            if !masked.is_empty() {
                return masked;
            }
        }
    }

    if let Some(q) = query {
        for pair in q.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k == "key" {
                    let decoded = percent_decode_minimal(v);
                    let masked = mask_key(&decoded);
                    if !masked.is_empty() {
                        return masked;
                    }
                }
            }
        }
    }

    String::new()
}

fn percent_decode_minimal(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Result of inspecting and optionally rewriting an outgoing request body.
#[derive(Debug, Clone)]
pub struct ParsedRequestBody {
    pub body: Vec<u8>,
    pub rewritten: bool,
    pub model: Option<String>,
    pub is_stream: bool,
}

/// Inspect a JSON request body to capture `model` and `stream`, and inject
/// `stream_options.include_usage = true` when ALL conditions hold:
/// - body is valid JSON object
/// - `stream` is `true`
/// - `protocol == Protocol::OpenaiChat`
/// - `inject_stream_usage == true`
///
/// Preserves existing fields inside `stream_options` and leaves non-matching
/// request bodies byte-for-byte untouched.
pub fn inspect_and_prepare_body(
    body: &[u8],
    protocol: Protocol,
    inject_stream_usage: bool,
) -> ParsedRequestBody {
    if body.is_empty() {
        return ParsedRequestBody {
            body: Vec::new(),
            rewritten: false,
            model: None,
            is_stream: false,
        };
    }

    let Ok(mut value) = serde_json::from_slice::<Value>(body) else {
        return ParsedRequestBody {
            body: body.to_vec(),
            rewritten: false,
            model: None,
            is_stream: false,
        };
    };

    let Some(obj) = value.as_object_mut() else {
        return ParsedRequestBody {
            body: body.to_vec(),
            rewritten: false,
            model: None,
            is_stream: false,
        };
    };

    let model = obj
        .get("model")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let is_stream = obj.get("stream").and_then(Value::as_bool).unwrap_or(false);

    if is_stream && protocol == Protocol::OpenaiChat && inject_stream_usage {
        let needs_rewrite = match obj.get_mut("stream_options") {
            Some(Value::Object(opts)) => {
                if opts.get("include_usage") == Some(&Value::Bool(true)) {
                    false
                } else {
                    opts.insert("include_usage".to_string(), Value::Bool(true));
                    true
                }
            }
            Some(Value::Null) | None => {
                let mut opts = serde_json::Map::new();
                opts.insert("include_usage".to_string(), Value::Bool(true));
                obj.insert("stream_options".to_string(), Value::Object(opts));
                true
            }
            Some(_) => false,
        };

        if needs_rewrite {
            if let Ok(serialized) = serde_json::to_vec(&value) {
                return ParsedRequestBody {
                    body: serialized,
                    rewritten: true,
                    model,
                    is_stream,
                };
            }
        }
    }

    ParsedRequestBody {
        body: body.to_vec(),
        rewritten: false,
        model,
        is_stream,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn strip_host_and_hop_by_hop_request_headers() {
        let mut h = HeaderMap::new();
        h.insert("host", HeaderValue::from_static("127.0.0.1:17321"));
        h.insert("authorization", HeaderValue::from_static("Bearer sk-test123456"));
        h.insert("x-api-key", HeaderValue::from_static("ant-key-987654"));
        h.insert("x-goog-api-key", HeaderValue::from_static("goog-key-123456"));
        h.insert("anthropic-version", HeaderValue::from_static("2023-06-01"));
        h.insert("content-length", HeaderValue::from_static("42"));
        h.insert("connection", HeaderValue::from_static("keep-alive, x-custom-hop"));
        h.insert("keep-alive", HeaderValue::from_static("timeout=5"));
        h.insert("proxy-authenticate", HeaderValue::from_static("Basic"));
        h.insert("proxy-authorization", HeaderValue::from_static("Basic abc"));
        h.insert("te", HeaderValue::from_static("trailers"));
        h.insert("trailers", HeaderValue::from_static("x-foo"));
        h.insert("transfer-encoding", HeaderValue::from_static("chunked"));
        h.insert("upgrade", HeaderValue::from_static("websocket"));
        h.insert("x-custom-hop", HeaderValue::from_static("strip-me"));
        h.insert("x-keep-me", HeaderValue::from_static("ok"));

        // Rewritten body strips content-length.
        let out = copy_request_headers(&h, true);
        assert!(out.get("host").is_none());
        assert!(out.get("content-length").is_none());
        assert!(out.get("connection").is_none());
        assert!(out.get("keep-alive").is_none());
        assert!(out.get("proxy-authenticate").is_none());
        assert!(out.get("proxy-authorization").is_none());
        assert!(out.get("te").is_none());
        assert!(out.get("trailers").is_none());
        assert!(out.get("transfer-encoding").is_none());
        assert!(out.get("upgrade").is_none());
        assert!(out.get("x-custom-hop").is_none());

        assert_eq!(out.get("authorization").unwrap(), "Bearer sk-test123456");
        assert_eq!(out.get("x-api-key").unwrap(), "ant-key-987654");
        assert_eq!(out.get("x-goog-api-key").unwrap(), "goog-key-123456");
        assert_eq!(out.get("anthropic-version").unwrap(), "2023-06-01");
        assert_eq!(out.get("x-keep-me").unwrap(), "ok");

        // Unmodified body keeps content-length.
        let out_same = copy_request_headers(&h, false);
        assert_eq!(out_same.get("content-length").unwrap(), "42");
    }

    #[test]
    fn strip_hop_by_hop_response_headers() {
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("content-type", "text/event-stream".parse().unwrap());
        h.insert("connection", "close, x-internal".parse().unwrap());
        h.insert("transfer-encoding", "chunked".parse().unwrap());
        h.insert("keep-alive", "timeout=10".parse().unwrap());
        h.insert("x-internal", "gone".parse().unwrap());
        h.insert("x-request-id", "req_123".parse().unwrap());

        let out = copy_response_headers(&h);
        assert_eq!(out.get("content-type").unwrap(), "text/event-stream");
        assert_eq!(out.get("x-request-id").unwrap(), "req_123");
        assert!(out.get("connection").is_none());
        assert!(out.get("transfer-encoding").is_none());
        assert!(out.get("keep-alive").is_none());
        assert!(out.get("x-internal").is_none());
    }

    #[test]
    fn api_key_masking_from_headers_and_query() {
        assert_eq!(mask_key(""), "");
        assert_eq!(mask_key("short"), "");
        assert_eq!(mask_key("1234567"), "");
        assert_eq!(mask_key("12345678"), "123…5678");
        assert_eq!(mask_key("sk-abcdefghijkl"), "sk-…ijkl");

        let mut h = HeaderMap::new();
        h.insert("authorization", HeaderValue::from_static("Bearer sk-proj-123456wxyz"));
        assert_eq!(extract_api_key_mask(&h, None), "sk-…wxyz");

        let mut h_lower = HeaderMap::new();
        h_lower.insert("authorization", HeaderValue::from_static("bearer sk-1122334455"));
        assert_eq!(extract_api_key_mask(&h_lower, None), "sk-…4455");

        let mut h_ant = HeaderMap::new();
        h_ant.insert("x-api-key", HeaderValue::from_static("sk-ant-api03-9988"));
        assert_eq!(extract_api_key_mask(&h_ant, None), "sk-…9988");

        let mut h_goog = HeaderMap::new();
        h_goog.insert("x-goog-api-key", HeaderValue::from_static("AIzaSyDUMMY1234"));
        assert_eq!(extract_api_key_mask(&h_goog, None), "AIz…1234");

        let empty = HeaderMap::new();
        assert_eq!(
            extract_api_key_mask(&empty, Some("alt=sse&key=AIzaSyQUERY9876")),
            "AIz…9876"
        );
        assert_eq!(extract_api_key_mask(&empty, Some("alt=sse")), "");
    }

    #[test]
    fn inject_stream_options_include_usage() {
        // Matching openai_chat + stream: true + inject: true without stream_options
        let body = br#"{"model":"gpt-4o","stream":true,"messages":[]}"#;
        let res = inspect_and_prepare_body(body, Protocol::OpenaiChat, true);
        assert!(res.rewritten);
        assert!(res.is_stream);
        assert_eq!(res.model.as_deref(), Some("gpt-4o"));
        let val: Value = serde_json::from_slice(&res.body).unwrap();
        assert_eq!(val["stream_options"]["include_usage"], Value::Bool(true));

        // Preserves existing stream_options fields
        let body2 = br#"{"model":"deepseek-chat","stream":true,"stream_options":{"continuous_usage_stats":true}}"#;
        let res2 = inspect_and_prepare_body(body2, Protocol::OpenaiChat, true);
        assert!(res2.rewritten);
        let val2: Value = serde_json::from_slice(&res2.body).unwrap();
        assert_eq!(val2["stream_options"]["include_usage"], Value::Bool(true));
        assert_eq!(
            val2["stream_options"]["continuous_usage_stats"],
            Value::Bool(true)
        );

        // Already true -> no rewrite
        let body3 = br#"{"model":"gpt-4o","stream":true,"stream_options":{"include_usage":true}}"#;
        let res3 = inspect_and_prepare_body(body3, Protocol::OpenaiChat, true);
        assert!(!res3.rewritten);
        assert_eq!(res3.body, body3);

        // inject_stream_usage: false -> no rewrite
        let res4 = inspect_and_prepare_body(body, Protocol::OpenaiChat, false);
        assert!(!res4.rewritten);
        assert_eq!(res4.body, body);

        // Non-streaming -> no rewrite
        let body5 = br#"{"model":"gpt-4o","stream":false}"#;
        let res5 = inspect_and_prepare_body(body5, Protocol::OpenaiChat, true);
        assert!(!res5.rewritten);
        assert!(!res5.is_stream);
        assert_eq!(res5.body, body5);

        // Other protocols -> no rewrite
        let res6 = inspect_and_prepare_body(body, Protocol::AnthropicMessages, true);
        assert!(!res6.rewritten);
        assert_eq!(res6.body, body);

        let res7 = inspect_and_prepare_body(body, Protocol::OpenaiResponses, true);
        assert!(!res7.rewritten);
        assert_eq!(res7.body, body);

        let res8 = inspect_and_prepare_body(body, Protocol::Gemini, true);
        assert!(!res8.rewritten);
        assert_eq!(res8.body, body);

        // Non-JSON body -> untouched
        let raw = b"not-json";
        let res9 = inspect_and_prepare_body(raw, Protocol::OpenaiChat, true);
        assert!(!res9.rewritten);
        assert_eq!(res9.body, raw);
        assert!(res9.model.is_none());
    }
}
