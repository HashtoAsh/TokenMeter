use serde::{Deserialize, Serialize};

use crate::usage::{Protocol, Usage};

/// Root schema for `data/providers.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPresetFile {
    pub updated_at: String,
    pub presets: Vec<ProviderPreset>,
}

/// A built-in provider preset entry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPreset {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub protocol: Protocol,
    pub currency: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inject_stream_usage: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub balance_adapter: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docs_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

impl ProviderPreset {
    /// Effective `injectStreamUsage` default for this preset.
    pub fn should_inject_stream_usage(&self) -> bool {
        self.inject_stream_usage
            .unwrap_or_else(|| self.protocol.default_inject_stream_usage())
    }
}

/// Root schema for `data/pricing.json` and user pricing overrides.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingTable {
    pub updated_at: String,
    pub rules: Vec<PricingRule>,
}

/// Per-1M-token pricing rule for a model glob pattern.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PricingRule {
    /// Optional provider ID filter (case-insensitive). If `None`, matches any provider.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    /// Case-insensitive glob pattern matched against model ID (`*` and `?` supported).
    pub pattern: String,
    /// ISO 4217 currency code (e.g. `"USD"`, `"CNY"`).
    pub currency: String,
    /// Price per 1M regular (non-cached, non-write) input tokens. `None` if unverified.
    #[serde(default)]
    pub input: Option<f64>,
    /// Price per 1M cached-input (cache hit) tokens. Falls back to `input` if `None`.
    #[serde(default, alias = "inputCacheHit")]
    pub input_cache_hit: Option<f64>,
    /// Price per 1M cache-write tokens. Falls back to `input` if `None`.
    #[serde(default, alias = "cacheWrite")]
    pub cache_write: Option<f64>,
    /// Price per 1M output tokens (including reasoning tokens per `Usage` contract). `None` if unverified.
    #[serde(default)]
    pub output: Option<f64>,
    #[serde(
        default,
        rename = "sourceUrl",
        alias = "source_url",
        skip_serializing_if = "Option::is_none"
    )]
    pub source_url: Option<String>,
    #[serde(
        default,
        rename = "updatedAt",
        alias = "updated_at",
        skip_serializing_if = "Option::is_none"
    )]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// Result of pricing lookup and cost calculation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostEstimate {
    pub cost: f64,
    pub currency: String,
    pub pattern: String,
    pub provider: Option<String>,
}

impl PricingRule {
    /// Calculate cost for the given `Usage` matching `usage.rs` semantics:
    /// - `regular_input = input - cached_input - cache_write` billed at `self.input`
    /// - `cached_input` billed at `self.input_cache_hit.unwrap_or(input)`
    /// - `cache_write` billed at `self.cache_write.unwrap_or(input)`
    /// - `output` (already includes `reasoning`) billed at `self.output`
    ///
    /// Returns `None` if either `input` or `output` price is missing (`None`).
    pub fn calculate_cost(&self, usage: &Usage) -> Option<f64> {
        let input_rate = self.input?;
        let output_rate = self.output?;
        let cache_hit_rate = self.input_cache_hit.unwrap_or(input_rate);
        let cache_write_rate = self.cache_write.unwrap_or(input_rate);

        let regular_input = usage.regular_input() as f64;
        let cached_input = usage.cached_input as f64;
        let cache_write = usage.cache_write as f64;
        let output = usage.output as f64;

        Some(
            (regular_input * input_rate
                + cached_input * cache_hit_rate
                + cache_write * cache_write_rate
                + output * output_rate)
                / 1_000_000.0,
        )
    }

    fn specificity(&self, provider_matched: bool) -> (bool, bool, usize, isize) {
        let mut literal_chars = 0usize;
        let mut wildcards = 0isize;
        for ch in self.pattern.chars() {
            match ch {
                '*' | '?' => wildcards += 1,
                _ => literal_chars += 1,
            }
        }
        (provider_matched, wildcards == 0, literal_chars, -wildcards)
    }
}

impl PricingTable {
    /// Find the best matching pricing rule for `(provider_id, model)`.
    ///
    /// Rule precedence:
    /// 1. Exact case-insensitive `provider` match beats wildcard (`provider: None`).
    ///    Rules scoped to a different provider are skipped.
    /// 2. Exact model match (no `*` / `?`) beats glob match.
    /// 3. More non-wildcard characters beat fewer.
    /// 4. Fewer wildcards beat more.
    /// 5. Tie-break: first matching rule in `self.rules` wins.
    pub fn match_rule(&self, provider_id: Option<&str>, model: &str) -> Option<&PricingRule> {
        let mut best: Option<((bool, bool, usize, isize), &PricingRule)> = None;

        for rule in &self.rules {
            let provider_matched = match (&rule.provider, provider_id) {
                (Some(rule_prov), Some(pid)) if rule_prov.eq_ignore_ascii_case(pid) => true,
                (Some(_), _) => continue,
                (None, _) => false,
            };

            if !glob_match(&rule.pattern, model) {
                continue;
            }

            let score = rule.specificity(provider_matched);
            if best.map_or(true, |(best_score, _)| score > best_score) {
                best = Some((score, rule));
            }
        }

        best.map(|(_, rule)| rule)
    }

    /// Match a pricing rule and calculate the cost for `usage`.
    /// Returns `None` if no rule matches or if the matched rule has unverified (`null`) prices.
    pub fn calculate_cost(
        &self,
        provider_id: Option<&str>,
        model: &str,
        usage: &Usage,
    ) -> Option<CostEstimate> {
        let rule = self.match_rule(provider_id, model)?;
        let cost = rule.calculate_cost(usage)?;
        Some(CostEstimate {
            cost,
            currency: rule.currency.clone(),
            pattern: rule.pattern.clone(),
            provider: rule.provider.clone(),
        })
    }
}

/// Case-insensitive glob matching supporting `*` (any sequence) and `?` (single char).
pub fn glob_match(pattern: &str, text: &str) -> bool {
    let pat: Vec<char> = pattern.chars().map(|c| c.to_ascii_lowercase()).collect();
    let txt: Vec<char> = text.chars().map(|c| c.to_ascii_lowercase()).collect();

    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx: usize = 0;

    while ti < txt.len() {
        if pi < pat.len() && (pat[pi] == '?' || pat[pi] == txt[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < pat.len() && pat[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }

    while pi < pat.len() && pat[pi] == '*' {
        pi += 1;
    }

    pi == pat.len()
}

/// Embedded default provider presets compiled from `data/providers.json`.
pub const DEFAULT_PROVIDERS_JSON: &str = include_str!("../data/providers.json");

/// Embedded default pricing table compiled from `data/pricing.json`.
pub const DEFAULT_PRICING_JSON: &str = include_str!("../data/pricing.json");

/// Parse and return the embedded default provider presets.
pub fn default_provider_presets() -> Result<ProviderPresetFile, serde_json::Error> {
    serde_json::from_str(DEFAULT_PROVIDERS_JSON)
}

/// Parse and return the embedded default pricing table.
pub fn default_pricing_table() -> Result<PricingTable, serde_json::Error> {
    serde_json::from_str(DEFAULT_PRICING_JSON)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx_eq(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-12
    }

    #[test]
    fn glob_matching_cases() {
        assert!(glob_match("gpt-4o", "gpt-4o"));
        assert!(glob_match("GPT-4O", "gpt-4o"));
        assert!(!glob_match("gpt-4o", "gpt-4o-mini"));
        assert!(glob_match("gpt-4o*", "gpt-4o-mini"));
        assert!(glob_match("gpt-4o*", "gpt-4o"));
        assert!(glob_match("claude-?-sonnet*", "claude-4-sonnet-20250514"));
        assert!(!glob_match("claude-?-sonnet*", "claude-35-sonnet"));
        assert!(glob_match("*deepseek-chat*", "deepseek/deepseek-chat-v3"));
        assert!(glob_match("*", "anything"));
        assert!(glob_match("model-a**b", "model-axxxb"));
    }

    #[test]
    fn rule_matching_precedence() {
        let table = PricingTable {
            updated_at: "2026-04-01".into(),
            rules: vec![
                PricingRule {
                    provider: None,
                    pattern: "*".into(),
                    currency: "USD".into(),
                    input: Some(1.0),
                    input_cache_hit: None,
                    cache_write: None,
                    output: Some(2.0),
                    source_url: None,
                    updated_at: None,
                    note: None,
                },
                PricingRule {
                    provider: None,
                    pattern: "gpt-4o*".into(),
                    currency: "USD".into(),
                    input: Some(2.5),
                    input_cache_hit: Some(1.25),
                    cache_write: None,
                    output: Some(10.0),
                    source_url: None,
                    updated_at: None,
                    note: None,
                },
                PricingRule {
                    provider: None,
                    pattern: "gpt-4o-mini".into(),
                    currency: "USD".into(),
                    input: Some(0.15),
                    input_cache_hit: Some(0.075),
                    cache_write: None,
                    output: Some(0.60),
                    source_url: None,
                    updated_at: None,
                    note: None,
                },
                PricingRule {
                    provider: Some("openrouter".into()),
                    pattern: "gpt-4o*".into(),
                    currency: "USD".into(),
                    input: Some(2.6),
                    input_cache_hit: Some(1.3),
                    cache_write: None,
                    output: Some(10.4),
                    source_url: None,
                    updated_at: None,
                    note: None,
                },
            ],
        };

        assert_eq!(
            table.match_rule(Some("openai"), "gpt-4o-mini").unwrap().pattern,
            "gpt-4o-mini"
        );
        assert_eq!(
            table.match_rule(Some("openai"), "gpt-4o-2024-08-06").unwrap().pattern,
            "gpt-4o*"
        );
        let or_rule = table.match_rule(Some("openrouter"), "gpt-4o-mini").unwrap();
        assert_eq!(or_rule.provider.as_deref(), Some("openrouter"));
        assert_eq!(or_rule.input, Some(2.6));
        assert_eq!(
            table.match_rule(Some("custom"), "unknown-model").unwrap().pattern,
            "*"
        );
    }

    #[test]
    fn cost_calculation_with_cache_hit_and_write() {
        // Regular input: 200k, cache hit: 600k, cache write: 200k (total input: 1M), output: 500k
        let usage = Usage {
            input: 1_000_000,
            cached_input: 600_000,
            cache_write: 200_000,
            output: 500_000,
            reasoning: 100_000,
        };
        let rule = PricingRule {
            provider: Some("anthropic".into()),
            pattern: "claude-sonnet-*".into(),
            currency: "USD".into(),
            input: Some(3.0),
            input_cache_hit: Some(0.3),
            cache_write: Some(3.75),
            output: Some(15.0),
            source_url: None,
            updated_at: None,
            note: None,
        };

        // 0.2 * 3.0 + 0.6 * 0.3 + 0.2 * 3.75 + 0.5 * 15.0
        // = 0.6 + 0.18 + 0.75 + 7.5 = 9.03
        let cost = rule.calculate_cost(&usage).unwrap();
        assert!(approx_eq(cost, 9.03), "got {cost}");
    }

    #[test]
    fn cost_calculation_falls_back_to_input_when_cache_price_missing() {
        let usage = Usage {
            input: 1_000_000,
            cached_input: 400_000,
            cache_write: 0,
            output: 1_000_000,
            reasoning: 0,
        };
        let rule = PricingRule {
            provider: None,
            pattern: "test-model".into(),
            currency: "CNY".into(),
            input: Some(2.0),
            input_cache_hit: None,
            cache_write: None,
            output: Some(8.0),
            source_url: None,
            updated_at: None,
            note: None,
        };
        let cost = rule.calculate_cost(&usage).unwrap();
        assert!(approx_eq(cost, 10.0), "got {cost}");
    }

    #[test]
    fn unverified_pricing_returns_none() {
        let table = PricingTable {
            updated_at: "2026-04-01".into(),
            rules: vec![PricingRule {
                provider: Some("mystery".into()),
                pattern: "mystery-*".into(),
                currency: "USD".into(),
                input: None,
                input_cache_hit: None,
                cache_write: None,
                output: Some(1.0),
                source_url: None,
                updated_at: None,
                note: None,
            }],
        };
        let usage = Usage {
            input: 1000,
            output: 100,
            ..Default::default()
        };
        assert!(table.calculate_cost(Some("mystery"), "mystery-1", &usage).is_none());
    }

    #[test]
    fn provider_preset_json_roundtrip() {
        let json = r#"{
            "updatedAt": "2026-04-01",
            "presets": [
                {
                    "id": "deepseek",
                    "name": "DeepSeek",
                    "baseUrl": "https://api.deepseek.com",
                    "protocol": "openai_chat",
                    "currency": "CNY",
                    "injectStreamUsage": true,
                    "balanceAdapter": "deepseek"
                },
                {
                    "id": "anthropic",
                    "name": "Anthropic",
                    "baseUrl": "https://api.anthropic.com",
                    "protocol": "anthropic_messages",
                    "currency": "USD"
                }
            ]
        }"#;
        let parsed: ProviderPresetFile = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.presets.len(), 2);
        assert!(parsed.presets[0].should_inject_stream_usage());
        assert!(!parsed.presets[1].should_inject_stream_usage());
    }

    #[test]
    fn embedded_data_files_deserialize_cleanly() {
        let providers = default_provider_presets().expect("providers.json must deserialize");
        assert!(!providers.updated_at.is_empty());
        assert!(!providers.presets.is_empty());

        let pricing = default_pricing_table().expect("pricing.json must deserialize");
        assert!(!pricing.updated_at.is_empty());
        assert!(!pricing.rules.is_empty());
        for rule in &pricing.rules {
            if let Some(pid) = &rule.provider {
                assert!(
                    providers.presets.iter().any(|p| p.id == *pid),
                    "pricing rule references unknown provider preset: {pid}"
                );
            }
        }

        // Verify cost calculation against real deepseek-flash* rule:
        // regular input: 500k * 2.0 = 1.0, cached: 500k * 0.04 = 0.02, output: 250k * 8.0 = 2.0 -> 3.02 CNY
        let usage = Usage {
            input: 1_000_000,
            cached_input: 500_000,
            cache_write: 0,
            output: 250_000,
            reasoning: 0,
        };
        let est = pricing
            .calculate_cost(Some("deepseek"), "deepseek-flash", &usage)
            .expect("deepseek-flash should have a priced rule");
        assert_eq!(est.currency, "CNY");
        assert!(approx_eq(est.cost, 3.02), "got {}", est.cost);

        // Verify unverified legacy rule returns None instead of inventing a price.
        assert!(pricing
            .calculate_cost(Some("deepseek"), "deepseek-chat", &usage)
            .is_none());
    }
}
