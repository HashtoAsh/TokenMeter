use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::sse::{SseEvent, SseParser};

/// Supported LLM wire protocols.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Protocol {
    OpenaiChat,
    OpenaiResponses,
    AnthropicMessages,
    Gemini,
}

impl Protocol {
    pub fn as_str(&self) -> &'static str {
        match self {
            Protocol::OpenaiChat => "openai_chat",
            Protocol::OpenaiResponses => "openai_responses",
            Protocol::AnthropicMessages => "anthropic_messages",
            Protocol::Gemini => "gemini",
        }
    }

    /// Whether the proxy should inject `stream_options.include_usage = true`
    /// by default for streaming requests on this protocol.
    pub fn default_inject_stream_usage(&self) -> bool {
        matches!(self, Protocol::OpenaiChat)
    }
}

impl fmt::Display for Protocol {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Protocol {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "openai_chat" => Ok(Protocol::OpenaiChat),
            "openai_responses" => Ok(Protocol::OpenaiResponses),
            "anthropic_messages" => Ok(Protocol::AnthropicMessages),
            "gemini" => Ok(Protocol::Gemini),
            other => Err(format!("unknown protocol: {other}")),
        }
    }
}

/// Unified token usage across all supported protocols.
///
/// ## Double-counting contract
/// - `input`: **Total** prompt/input tokens, INCLUDING `cached_input` and `cache_write`.
///   - For OpenAI / DeepSeek / Responses / Gemini, the API already includes cached tokens in `prompt_tokens` / `input_tokens` / `promptTokenCount`.
///   - For Anthropic Messages, the API reports `input_tokens` as *uncached* only, so we normalize `input = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`.
///   - Regular (non-cached, non-write) input tokens = `usage.regular_input()`.
/// - `cached_input`: Cache-read subset of `input`.
/// - `cache_write`: Cache-write subset of `input` (e.g. Anthropic `cache_creation_input_tokens`).
/// - `output`: **Total** output tokens, INCLUDING `reasoning`.
///   - For OpenAI / Responses, `completion_tokens` / `output_tokens` already include reasoning tokens.
///   - For Gemini, `thoughtsTokenCount` is separate from `candidatesTokenCount`, so we normalize `output = candidatesTokenCount + thoughtsTokenCount`.
/// - `reasoning`: Reasoning/thinking token subset of `output`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input: u64,
    pub cached_input: u64,
    pub cache_write: u64,
    pub output: u64,
    pub reasoning: u64,
}

impl Usage {
    /// Non-cached, non-cache-write input tokens billed at the standard input rate.
    pub fn regular_input(&self) -> u64 {
        self.input
            .saturating_sub(self.cached_input)
            .saturating_sub(self.cache_write)
    }

    /// Output tokens excluding reasoning/thinking tokens.
    pub fn non_reasoning_output(&self) -> u64 {
        self.output.saturating_sub(self.reasoning)
    }

    /// Total tokens processed (`input + output`).
    pub fn total_tokens(&self) -> u64 {
        self.input.saturating_add(self.output)
    }

    pub fn is_zero(&self) -> bool {
        self.input == 0
            && self.cached_input == 0
            && self.cache_write == 0
            && self.output == 0
            && self.reasoning == 0
    }
}

/// Extracted model name and normalized token usage from a response or stream.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedUsage {
    pub model: Option<String>,
    pub usage: Option<Usage>,
}

/// Parse a non-streaming JSON response body into `ParsedUsage`.
pub fn parse_json_response(protocol: Protocol, body: &[u8]) -> ParsedUsage {
    match serde_json::from_slice::<Value>(body) {
        Ok(value) => parse_json_value(protocol, &value),
        Err(_) => ParsedUsage::default(),
    }
}

/// Parse an already-deserialized non-streaming JSON response value.
pub fn parse_json_value(protocol: Protocol, value: &Value) -> ParsedUsage {
    match protocol {
        Protocol::OpenaiChat => ParsedUsage {
            model: non_empty_str(value.get("model")),
            usage: value.get("usage").and_then(parse_openai_chat_usage),
        },
        Protocol::OpenaiResponses => {
            let model = value
                .get("response")
                .and_then(|r| non_empty_str(r.get("model")))
                .or_else(|| non_empty_str(value.get("model")));
            let usage = value
                .get("response")
                .and_then(|r| r.get("usage"))
                .or_else(|| value.get("usage"))
                .and_then(parse_openai_responses_usage);
            ParsedUsage { model, usage }
        }
        Protocol::AnthropicMessages => {
            let model = non_empty_str(value.get("model")).or_else(|| {
                value
                    .get("message")
                    .and_then(|m| non_empty_str(m.get("model")))
            });
            let usage = value
                .get("usage")
                .or_else(|| value.get("message").and_then(|m| m.get("usage")))
                .and_then(parse_anthropic_usage);
            ParsedUsage { model, usage }
        }
        Protocol::Gemini => {
            let model = non_empty_str(value.get("modelVersion"))
                .or_else(|| non_empty_str(value.get("model")));
            let usage = value.get("usageMetadata").and_then(parse_gemini_usage);
            ParsedUsage { model, usage }
        }
    }
}

/// Convenience helper to parse a complete SSE stream byte slice.
pub fn parse_sse_stream(protocol: Protocol, bytes: &[u8]) -> ParsedUsage {
    let mut acc = UsageAccumulator::new(protocol);
    acc.feed_bytes(bytes);
    acc.finish()
}

/// Incremental SSE streaming usage accumulator.
#[derive(Debug)]
pub struct UsageAccumulator {
    protocol: Protocol,
    sse: SseParser,
    model: Option<String>,
    usage: Option<Usage>,
    saw_responses_completed: bool,
    anthropic_state: AnthropicAccumState,
}

#[derive(Debug, Default)]
struct AnthropicAccumState {
    seen: bool,
    raw_input: u64,
    cached_input: u64,
    cache_write: u64,
    output: u64,
}

impl AnthropicAccumState {
    fn update_from_usage_obj(&mut self, obj: &Value) {
        if !obj.is_object() {
            return;
        }
        let mut updated = false;
        if let Some(v) = get_u64(obj, "input_tokens") {
            self.raw_input = self.raw_input.max(v);
            updated = true;
        }
        if let Some(v) = get_u64(obj, "cache_read_input_tokens") {
            self.cached_input = self.cached_input.max(v);
            updated = true;
        }
        if let Some(v) = get_u64(obj, "cache_creation_input_tokens") {
            self.cache_write = self.cache_write.max(v);
            updated = true;
        }
        if let Some(v) = get_u64(obj, "output_tokens") {
            self.output = self.output.max(v);
            updated = true;
        }
        if updated {
            self.seen = true;
        }
    }

    fn to_usage(&self) -> Option<Usage> {
        if !self.seen {
            return None;
        }
        let input = self
            .raw_input
            .saturating_add(self.cached_input)
            .saturating_add(self.cache_write);
        Some(Usage {
            input,
            cached_input: self.cached_input,
            cache_write: self.cache_write,
            output: self.output,
            reasoning: 0,
        })
    }
}

impl UsageAccumulator {
    pub fn new(protocol: Protocol) -> Self {
        Self {
            protocol,
            sse: SseParser::new(),
            model: None,
            usage: None,
            saw_responses_completed: false,
            anthropic_state: AnthropicAccumState::default(),
        }
    }

    pub fn protocol(&self) -> Protocol {
        self.protocol
    }

    /// Feed a raw byte chunk from an SSE response stream.
    pub fn feed_bytes(&mut self, chunk: &[u8]) {
        let events = self.sse.feed(chunk);
        for event in &events {
            self.feed_event(event);
        }
    }

    /// Feed a single already-parsed `SseEvent`.
    pub fn feed_event(&mut self, event: &SseEvent) {
        if event.is_done() {
            return;
        }
        let trimmed = event.data.trim();
        if trimmed.is_empty() {
            return;
        }
        let Ok(value) = serde_json::from_str::<Value>(trimmed) else {
            return;
        };

        match self.protocol {
            Protocol::OpenaiChat => self.handle_openai_chat_event(&value),
            Protocol::OpenaiResponses => self.handle_openai_responses_event(event, &value),
            Protocol::AnthropicMessages => self.handle_anthropic_event(event, &value),
            Protocol::Gemini => self.handle_gemini_event(&value),
        }
    }

    /// Return the current extracted model and usage without consuming the accumulator.
    pub fn snapshot(&self) -> ParsedUsage {
        let usage = if self.protocol == Protocol::AnthropicMessages {
            self.anthropic_state.to_usage().or(self.usage)
        } else {
            self.usage
        };
        ParsedUsage {
            model: self.model.clone(),
            usage,
        }
    }

    /// Flush any buffered trailing SSE bytes and return the final `ParsedUsage`.
    pub fn finish(mut self) -> ParsedUsage {
        let tail = self.sse.finish();
        for event in &tail {
            self.feed_event(event);
        }
        self.snapshot()
    }

    fn set_model_if_missing(&mut self, candidate: Option<String>) {
        if self.model.is_none() {
            self.model = candidate;
        }
    }

    fn handle_openai_chat_event(&mut self, value: &Value) {
        self.set_model_if_missing(non_empty_str(value.get("model")));
        if let Some(usage) = value.get("usage").and_then(parse_openai_chat_usage) {
            self.usage = Some(usage);
        }
    }

    fn handle_openai_responses_event(&mut self, event: &SseEvent, value: &Value) {
        let event_type = event
            .event
            .as_deref()
            .or_else(|| value.get("type").and_then(Value::as_str));

        let model = value
            .get("response")
            .and_then(|r| non_empty_str(r.get("model")))
            .or_else(|| non_empty_str(value.get("model")));
        self.set_model_if_missing(model);

        let usage_val = value
            .get("response")
            .and_then(|r| r.get("usage"))
            .or_else(|| value.get("usage"));

        if let Some(u) = usage_val.and_then(parse_openai_responses_usage) {
            if matches!(event_type, Some("response.completed")) {
                self.usage = Some(u);
                self.saw_responses_completed = true;
            } else if !self.saw_responses_completed {
                // Keep usage from response.incomplete / response.failed / fallback events
                // only if response.completed hasn't already provided the authoritative usage.
                self.usage = Some(u);
            }
        }
    }

    fn handle_anthropic_event(&mut self, event: &SseEvent, value: &Value) {
        let event_type = event
            .event
            .as_deref()
            .or_else(|| value.get("type").and_then(Value::as_str));

        match event_type {
            Some("message_start") => {
                if let Some(msg) = value.get("message") {
                    self.set_model_if_missing(non_empty_str(msg.get("model")));
                    if let Some(u) = msg.get("usage") {
                        self.anthropic_state.update_from_usage_obj(u);
                    }
                }
            }
            Some("message_delta") => {
                if let Some(u) = value.get("usage") {
                    self.anthropic_state.update_from_usage_obj(u);
                }
            }
            _ => {
                // Capture model if unexpectedly provided on another event.
                let model = value
                    .get("message")
                    .and_then(|m| non_empty_str(m.get("model")))
                    .or_else(|| non_empty_str(value.get("model")));
                self.set_model_if_missing(model);
            }
        }
    }

    fn handle_gemini_event(&mut self, value: &Value) {
        let model = non_empty_str(value.get("modelVersion"))
            .or_else(|| non_empty_str(value.get("model")));
        self.set_model_if_missing(model);
        if let Some(usage) = value.get("usageMetadata").and_then(parse_gemini_usage) {
            self.usage = Some(usage);
        }
    }
}

fn parse_openai_chat_usage(obj: &Value) -> Option<Usage> {
    if !obj.is_object() {
        return None;
    }

    let prompt_tokens = get_u64(obj, "prompt_tokens");
    let completion_tokens = get_u64(obj, "completion_tokens");
    let ds_cache_hit = get_u64(obj, "prompt_cache_hit_tokens");
    let ds_cache_miss = get_u64(obj, "prompt_cache_miss_tokens");

    let details_cached = obj
        .get("prompt_tokens_details")
        .and_then(|d| get_u64(d, "cached_tokens"));
    let details_cache_write = obj
        .get("prompt_tokens_details")
        .and_then(|d| get_u64(d, "cache_write_tokens"));
    let details_reasoning = obj
        .get("completion_tokens_details")
        .and_then(|d| get_u64(d, "reasoning_tokens"));

    if prompt_tokens.is_none()
        && completion_tokens.is_none()
        && ds_cache_hit.is_none()
        && ds_cache_miss.is_none()
        && details_cached.is_none()
        && details_cache_write.is_none()
        && details_reasoning.is_none()
    {
        return None;
    }

    let cached_input = ds_cache_hit.or(details_cached).unwrap_or(0);
    let cache_write = details_cache_write.unwrap_or(0);
    let raw_input = prompt_tokens
        .unwrap_or_else(|| cached_input.saturating_add(ds_cache_miss.unwrap_or(0)));
    let input = raw_input.max(cached_input.saturating_add(cache_write));

    let reasoning = details_reasoning.unwrap_or(0);
    let output = completion_tokens.unwrap_or(0).max(reasoning);

    Some(Usage {
        input,
        cached_input,
        cache_write,
        output,
        reasoning,
    })
}

fn parse_openai_responses_usage(obj: &Value) -> Option<Usage> {
    if !obj.is_object() {
        return None;
    }

    let input_tokens = get_u64(obj, "input_tokens");
    let output_tokens = get_u64(obj, "output_tokens");
    let cached_tokens = obj
        .get("input_tokens_details")
        .and_then(|d| get_u64(d, "cached_tokens"));
    let reasoning_tokens = obj
        .get("output_tokens_details")
        .and_then(|d| get_u64(d, "reasoning_tokens"));

    if input_tokens.is_none()
        && output_tokens.is_none()
        && cached_tokens.is_none()
        && reasoning_tokens.is_none()
    {
        return None;
    }

    let cached_input = cached_tokens.unwrap_or(0);
    let input = input_tokens.unwrap_or(0).max(cached_input);
    let reasoning = reasoning_tokens.unwrap_or(0);
    let output = output_tokens.unwrap_or(0).max(reasoning);

    Some(Usage {
        input,
        cached_input,
        cache_write: 0,
        output,
        reasoning,
    })
}

fn parse_anthropic_usage(obj: &Value) -> Option<Usage> {
    if !obj.is_object() {
        return None;
    }
    let mut state = AnthropicAccumState::default();
    state.update_from_usage_obj(obj);
    state.to_usage()
}

fn parse_gemini_usage(obj: &Value) -> Option<Usage> {
    if !obj.is_object() {
        return None;
    }

    let prompt = get_u64(obj, "promptTokenCount");
    let candidates = get_u64(obj, "candidatesTokenCount");
    let cached = get_u64(obj, "cachedContentTokenCount");
    let thoughts = get_u64(obj, "thoughtsTokenCount");

    if prompt.is_none() && candidates.is_none() && cached.is_none() && thoughts.is_none() {
        return None;
    }

    let cached_input = cached.unwrap_or(0);
    let input = prompt.unwrap_or(0).max(cached_input);
    let reasoning = thoughts.unwrap_or(0);
    let output = candidates.unwrap_or(0).saturating_add(reasoning);

    Some(Usage {
        input,
        cached_input,
        cache_write: 0,
        output,
        reasoning,
    })
}

fn get_u64(obj: &Value, key: &str) -> Option<u64> {
    obj.get(key).and_then(Value::as_u64)
}

fn non_empty_str(val: Option<&Value>) -> Option<String> {
    val.and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openai_chat_non_streaming_with_cached_and_reasoning() {
        let body = br#"{
            "id": "chatcmpl-123",
            "model": "gpt-4o-mini-2024-07-18",
            "choices": [{"message": {"role": "assistant", "content": "hi"}}],
            "usage": {
                "prompt_tokens": 1000,
                "completion_tokens": 250,
                "total_tokens": 1250,
                "prompt_tokens_details": {"cached_tokens": 600},
                "completion_tokens_details": {"reasoning_tokens": 100}
            }
        }"#;

        let parsed = parse_json_response(Protocol::OpenaiChat, body);
        assert_eq!(parsed.model.as_deref(), Some("gpt-4o-mini-2024-07-18"));
        let u = parsed.usage.unwrap();
        assert_eq!(
            u,
            Usage {
                input: 1000,
                cached_input: 600,
                cache_write: 0,
                output: 250,
                reasoning: 100,
            }
        );
        assert_eq!(u.regular_input(), 400);
        assert_eq!(u.non_reasoning_output(), 150);
    }

    #[test]
    fn openai_chat_deepseek_cache_fields() {
        let body = br#"{
            "model": "deepseek-chat",
            "usage": {
                "prompt_tokens": 1200,
                "completion_tokens": 300,
                "prompt_cache_hit_tokens": 900,
                "prompt_cache_miss_tokens": 300
            }
        }"#;
        let parsed = parse_json_response(Protocol::OpenaiChat, body);
        assert_eq!(parsed.model.as_deref(), Some("deepseek-chat"));
        assert_eq!(
            parsed.usage,
            Some(Usage {
                input: 1200,
                cached_input: 900,
                cache_write: 0,
                output: 300,
                reasoning: 0,
            })
        );

        // DeepSeek variant where prompt_tokens is omitted
        let body_no_prompt = br#"{
            "model": "deepseek-reasoner",
            "usage": {
                "completion_tokens": 500,
                "prompt_cache_hit_tokens": 400,
                "prompt_cache_miss_tokens": 150,
                "completion_tokens_details": {"reasoning_tokens": 350}
            }
        }"#;
        let parsed2 = parse_json_response(Protocol::OpenaiChat, body_no_prompt);
        assert_eq!(
            parsed2.usage,
            Some(Usage {
                input: 550,
                cached_input: 400,
                cache_write: 0,
                output: 500,
                reasoning: 350,
            })
        );
    }

    #[test]
    fn openai_chat_streaming_with_split_chunks() {
        let stream = concat!(
            "data: {\"id\":\"1\",\"model\":\"gpt-4o\",\"choices\":[{\"delta\":{\"content\":\"Hi\"}}],\"usage\":null}\n\n",
            "data: {\"id\":\"1\",\"model\":\"gpt-4o\",\"choices\":[],\"usage\":{\"prompt_tokens\":800,\"completion_tokens\":120,\"prompt_tokens_details\":{\"cached_tokens\":512},\"completion_tokens_details\":{\"reasoning_tokens\":20}}}\n\n",
            "data: [DONE]\n\n"
        );
        let mut acc = UsageAccumulator::new(Protocol::OpenaiChat);
        for chunk in stream.as_bytes().chunks(7) {
            acc.feed_bytes(chunk);
        }
        let parsed = acc.finish();
        assert_eq!(parsed.model.as_deref(), Some("gpt-4o"));
        assert_eq!(
            parsed.usage,
            Some(Usage {
                input: 800,
                cached_input: 512,
                cache_write: 0,
                output: 120,
                reasoning: 20,
            })
        );
    }

    #[test]
    fn openai_responses_non_streaming() {
        let body = br#"{
            "id": "resp_abc",
            "model": "gpt-4.1",
            "usage": {
                "input_tokens": 2000,
                "input_tokens_details": {"cached_tokens": 1024},
                "output_tokens": 450,
                "output_tokens_details": {"reasoning_tokens": 150},
                "total_tokens": 2450
            }
        }"#;
        let parsed = parse_json_response(Protocol::OpenaiResponses, body);
        assert_eq!(parsed.model.as_deref(), Some("gpt-4.1"));
        assert_eq!(
            parsed.usage,
            Some(Usage {
                input: 2000,
                cached_input: 1024,
                cache_write: 0,
                output: 450,
                reasoning: 150,
            })
        );
    }

    #[test]
    fn openai_responses_streaming() {
        let stream = concat!(
            "event: response.created\n",
            "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\",\"model\":\"o4-mini\"}}\n\n",
            "event: response.output_text.delta\n",
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n",
            "event: response.completed\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"model\":\"o4-mini\",\"usage\":{\"input_tokens\":1500,\"input_tokens_details\":{\"cached_tokens\":500},\"output_tokens\":300,\"output_tokens_details\":{\"reasoning_tokens\":200}}}}\n\n",
            "data: [DONE]\n\n"
        );
        let parsed = parse_sse_stream(Protocol::OpenaiResponses, stream.as_bytes());
        assert_eq!(parsed.model.as_deref(), Some("o4-mini"));
        assert_eq!(
            parsed.usage,
            Some(Usage {
                input: 1500,
                cached_input: 500,
                cache_write: 0,
                output: 300,
                reasoning: 200,
            })
        );
    }

    #[test]
    fn anthropic_non_streaming_normalizes_total_input() {
        let body = br#"{
            "id": "msg_01",
            "model": "claude-sonnet-4-20250514",
            "usage": {
                "input_tokens": 300,
                "cache_creation_input_tokens": 500,
                "cache_read_input_tokens": 1200,
                "output_tokens": 250
            }
        }"#;
        let parsed = parse_json_response(Protocol::AnthropicMessages, body);
        assert_eq!(parsed.model.as_deref(), Some("claude-sonnet-4-20250514"));
        let u = parsed.usage.unwrap();
        assert_eq!(
            u,
            Usage {
                input: 2000,
                cached_input: 1200,
                cache_write: 500,
                output: 250,
                reasoning: 0,
            }
        );
        assert_eq!(u.regular_input(), 300);
    }

    #[test]
    fn anthropic_streaming_split_message_start_and_delta() {
        let stream = concat!(
            "event: message_start\n",
            "data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"model\":\"glm-4.5\",\"usage\":{\"input_tokens\":100,\"cache_creation_input_tokens\":200,\"cache_read_input_tokens\":700,\"output_tokens\":1}}}\n\n",
            "event: content_block_delta\n",
            "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi\"}}\n\n",
            "event: message_delta\n",
            "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":180}}\n\n",
            "event: message_stop\n",
            "data: {\"type\":\"message_stop\"}\n\n"
        );
        let mut acc = UsageAccumulator::new(Protocol::AnthropicMessages);
        for chunk in stream.as_bytes().chunks(11) {
            acc.feed_bytes(chunk);
        }
        let parsed = acc.finish();
        assert_eq!(parsed.model.as_deref(), Some("glm-4.5"));
        let u = parsed.usage.unwrap();
        assert_eq!(
            u,
            Usage {
                input: 1000,
                cached_input: 700,
                cache_write: 200,
                output: 180,
                reasoning: 0,
            }
        );
        assert_eq!(u.regular_input(), 100);
    }

    #[test]
    fn gemini_non_streaming_with_cached_and_thoughts() {
        let body = br#"{
            "modelVersion": "gemini-2.5-pro",
            "usageMetadata": {
                "promptTokenCount": 2000,
                "cachedContentTokenCount": 1200,
                "candidatesTokenCount": 300,
                "thoughtsTokenCount": 400,
                "totalTokenCount": 2700
            }
        }"#;
        let parsed = parse_json_response(Protocol::Gemini, body);
        assert_eq!(parsed.model.as_deref(), Some("gemini-2.5-pro"));
        let u = parsed.usage.unwrap();
        assert_eq!(
            u,
            Usage {
                input: 2000,
                cached_input: 1200,
                cache_write: 0,
                output: 700,
                reasoning: 400,
            }
        );
        assert_eq!(u.regular_input(), 800);
        assert_eq!(u.non_reasoning_output(), 300);
    }

    #[test]
    fn gemini_streaming_accumulates_final_metadata() {
        let stream = concat!(
            "data: {\"modelVersion\":\"gemini-2.5-flash\",\"usageMetadata\":{\"promptTokenCount\":500,\"candidatesTokenCount\":10,\"thoughtsTokenCount\":20}}\r\n\r\n",
            "data: {\"modelVersion\":\"gemini-2.5-flash\",\"usageMetadata\":{\"promptTokenCount\":500,\"cachedContentTokenCount\":300,\"candidatesTokenCount\":100,\"thoughtsTokenCount\":80}}\r\n\r\n"
        );
        let parsed = parse_sse_stream(Protocol::Gemini, stream.as_bytes());
        assert_eq!(parsed.model.as_deref(), Some("gemini-2.5-flash"));
        assert_eq!(
            parsed.usage,
            Some(Usage {
                input: 500,
                cached_input: 300,
                cache_write: 0,
                output: 180,
                reasoning: 80,
            })
        );
    }

    #[test]
    fn protocol_serde_roundtrip() {
        let cases = [
            (Protocol::OpenaiChat, "\"openai_chat\""),
            (Protocol::OpenaiResponses, "\"openai_responses\""),
            (Protocol::AnthropicMessages, "\"anthropic_messages\""),
            (Protocol::Gemini, "\"gemini\""),
        ];
        for (proto, expected) in cases {
            assert_eq!(serde_json::to_string(&proto).unwrap(), expected);
            assert_eq!(serde_json::from_str::<Protocol>(expected).unwrap(), proto);
        }
    }

    #[test]
    fn ignores_empty_usage_object_and_invalid_json() {
        assert_eq!(parse_json_response(Protocol::OpenaiChat, b"not json").usage, None);
        assert_eq!(
            parse_json_response(Protocol::OpenaiChat, br#"{"model":"x","usage":{}}"#).usage,
            None
        );
    }
}
