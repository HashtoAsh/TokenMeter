# TokenMeter — Interfaces and Protocols (v0.2.0)

TokenMeter exposes three interfaces:
1. **Local HTTP usage proxy** (`127.0.0.1:{port}`) called by your AI tools and SDKs.
2. **Outbound balance HTTP calls** to official provider read-only endpoints.
3. **Tauri 2 IPC** (18 commands + 3 events) between the React frontend and Rust backend.

---

## 1. Local HTTP Proxy Contract

| Item | Specification |
|---|---|
| Bind address | `127.0.0.1:{port}` exclusively (default `17321`, configurable via `proxy.port`) |
| Route patterns | `ANY /{tool}/{provider}` and `ANY /{tool}/{provider}/*rest` |
| Upstream mapping | `{provider.baseUrl}/{rest}?{query}` (query string preserved verbatim) |
| Max request body | `64 MiB` |
| Request headers stripped | `host`, `accept-encoding`, RFC 7230 hop-by-hop headers (plus any listed in `Connection`), and `content-length` only when the body is rewritten |
| Response headers stripped | RFC 7230 hop-by-hop headers (plus any listed in `Connection`) |
| Auth headers forwarded | `Authorization`, `x-api-key`, `x-goog-api-key`, `anthropic-version`, and all other non-hop-by-hop headers verbatim |
| Key fingerprint (`key_mask`) | `first3…last4` (e.g. `sk-…abcd`) from `Authorization: Bearer`, `x-api-key`, `x-goog-api-key`, or `?key=`; omitted (`""`) if length ≤ 7 |
| Stream usage injection | When `protocol == "openai_chat"`, `stream == true`, and `provider.injectStreamUsage == true`, injects `stream_options.include_usage = true` into the JSON body (preserves existing `stream_options` fields) |
| Streaming behavior | Zero full-response buffering: SSE chunks are forwarded as received and fed incrementally to `tm-core` |
| Error responses | Upstream non-2xx status codes and bodies pass through verbatim. Unknown provider returns `404` (`provider_not_found`); upstream connect/read errors return `502` (`proxy_upstream_error` / `proxy_upstream_read_error`) |

### Supported Wire Protocols

| Protocol | Non-streaming JSON | Streaming SSE | Normalization Notes |
|---|---|---|---|
| `openai_chat` | `usage.prompt_tokens`, `completion_tokens`, `prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens`, DeepSeek `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` | Final chunk usage (requires `stream_options.include_usage: true` on most APIs) | `input` includes `cached_input`; `output` includes `reasoning` |
| `openai_responses` | `usage.input_tokens`, `output_tokens`, `input_tokens_details.cached_tokens` | `response.completed` event | Same unified `Usage` contract |
| `anthropic_messages` | `usage.input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens` | Merges `message_start.message.usage` + `message_delta.usage` | Normalized so `input = input_tokens + cache_read_input_tokens + cache_creation_input_tokens` |
| `gemini` | `usageMetadata.promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount` | Incremental `usageMetadata` across chunks; model extracted from URL path `models/{model}:...` if absent in body | Normalized so `output = candidatesTokenCount + thoughtsTokenCount` |

---

## 2. Official Read-Only Balance Adapters

All balance requests send `GET` with `Authorization: Bearer <key>` and `Accept: application/json` (10s connect timeout, 15s request timeout, `User-Agent: TokenMeter/0.2`). API keys are fetched from Windows Credential Manager (`service = "TokenMeter"`, `account = "balance:{provider_id}"`).

| Adapter ID | Endpoint | Extracted Field(s) | Currency |
|---|---|---|---|
| `deepseek` | `https://api.deepseek.com/user/balance` | `balance_infos[].total_balance` (prefers `CNY` entry) | `CNY` / `USD` |
| `kimi` | `https://api.moonshot.cn/v1/users/me/balance` | `data.available_balance` | `CNY` |
| `siliconflow` | `https://api.siliconflow.cn/v1/user/info` | `data.totalBalance` (fallback `data.balance`) | `CNY` |
| `openrouter` | `https://openrouter.ai/api/v1/credits` | `data.total_credits - data.total_usage` | `USD` |

Any other provider/adapter returns `"该厂商未提供余额接口"`. Error text is scrubbed to replace any echoed key with `[REDACTED]`.

---

## 3. Tauri 2 Commands (IPC)

All 18 commands are registered in `src-tauri/src/main.rs` and implemented in `src-tauri/src/commands.rs`. Command names are `snake_case`; JSON fields are `camelCase` (except pricing rule fields `input_cache_hit` and `cache_write`, which serialize in `snake_case` matching `tm-core`). Failures return `Err(String)`.

### Analytics & Requests

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `get_overview` | `range: "today" \| "7d" \| "30d"` | `Overview` | Totals strictly grouped by currency (`totalsByCurrency`), `byTool`, `byProvider`, `byModel`, `daily`, `totalRequests`, `totalErrors`, `lastRequestTs` |
| `list_requests` | `params?: { limit?, before?, providerId?, tool? }` | `RequestRecord[]` | Newest-first cursor pagination (`id < before`); `limit` defaults to 50 and is clamped to `1..=500` |
| `export_csv` | `range: "today" \| "7d" \| "30d"` | `string` | Returns RFC 4180 CSV content for requests in the given range |

### Configuration & Providers

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `get_config` | — | `AppConfig` | Returns current in-memory v2 configuration |
| `save_config` | `config: AppConfig` | `AppConfig` | Validates providers, normalizes defaults, writes `config.json`, updates in-memory state |
| `list_provider_presets` | — | `ProviderPreset[]` | Returns the 16 built-in presets embedded from `tm-core/data/providers.json` |
| `upsert_provider` | `provider: ProviderConfig` | `AppConfig` | Validates and inserts/replaces a provider by `id`, persists `config.json` |
| `delete_provider` | `id: string` | `AppConfig` | Removes a provider by `id`, persists `config.json` |

### Local Proxy

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `get_proxy_status` | — | `ProxyStatus` | `{ running: boolean, port: number, error?: string }` |
| `restart_proxy` | — | `ProxyStatus` | Stops any active listener, restarts based on current `config.proxy`, emits `proxy-status` |

### Balances & Credentials

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `set_balance_key` | `providerId: string, key: string` | `void` | Stores key in Windows Credential Manager (`balance:{providerId}`); never written to disk |
| `clear_balance_key` | `providerId: string` | `void` | Deletes key from Windows Credential Manager (idempotent if absent) |
| `get_balances` | — | `BalanceSnapshot[]` | Returns latest stored snapshot per provider from `balance_snapshots` |
| `refresh_balances` | — | `BalanceSnapshot[]` | Immediately queries all configured providers with supported adapters and stored keys; emits `balances-updated` |

### Pricing Overrides

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `get_pricing` | — | `PricingTable` | Loads `pricing_overrides.json` if present, otherwise returns embedded `tm-core/data/pricing.json` |
| `save_pricing` | `pricing: PricingTable` | `PricingTable` | Writes `pricing_overrides.json`; proxy hot-reloads on mtime change |

### Autostart (`tauri-plugin-autostart`)

| Command | Arguments | Returns | Description |
|---|---|---|---|
| `get_autostart` | — | `boolean` | Checks whether launch at startup is enabled |
| `set_autostart` | `enabled: boolean` | `boolean` | Enables/disables launch at startup and returns updated status |

---

## 4. Events

| Event Name | Payload Type | Emitted When | Frontend Action |
|---|---|---|---|
| `request-recorded` | `RequestRecord` | After the proxy inserts a completed/failed request into SQLite | Prepends record to live feed (if matching filters) and refreshes overview |
| `balances-updated` | `BalanceSnapshot[]` | After scheduled or manual balance refresh completes | Updates `balances` state |
| `proxy-status` | `ProxyStatus` | On startup and after `restart_proxy` | Updates live proxy status indicator |

---

## 5. Configuration Schema (`config.json` v2)

Stored at `<app_config_dir>/config.json` (UTF-8 JSON, `camelCase`):

```json
{
  "version": 2,
  "proxy": {
    "port": 17321,
    "enabled": true
  },
  "providers": [
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "baseUrl": "https://api.deepseek.com",
      "protocol": "openai_chat",
      "currency": "CNY",
      "injectStreamUsage": true,
      "balanceAdapter": "deepseek"
    }
  ],
  "budget": {
    "daily": 10.0,
    "currency": "CNY"
  },
  "retentionDays": 90,
  "balanceRefreshMinutes": 15
}
```

- `providers[].protocol`: must be one of `"openai_chat"`, `"openai_responses"`, `"anthropic_messages"`, `"gemini"`.
- `budget.daily`: optional daily budget threshold for the edge bar and status warnings.
- Corrupt `config.json` is backed up to `config.json.bak.<YYYYMMDDHHMMSS>` and reset to defaults.
- **No API keys are ever stored in `config.json`.**

---

## 6. Pricing Schema (`pricing_overrides.json` / `pricing.json`)

Rates are **per 1,000,000 tokens**:

```json
{
  "updatedAt": "2027-01-01",
  "rules": [
    {
      "provider": "deepseek",
      "pattern": "deepseek-chat*",
      "currency": "CNY",
      "input": 2.0,
      "input_cache_hit": 0.5,
      "cache_write": null,
      "output": 8.0,
      "sourceUrl": "https://api-docs.deepseek.com/",
      "updatedAt": "2027-01-01",
      "note": "Example rule"
    }
  ]
}
```

Cost formula (`tm-core::pricing::PricingRule::calculate_cost`):

```text
cost = (regular_input * input
      + cached_input  * (input_cache_hit ?? input)
      + cache_write   * (cache_write     ?? input)
      + output        * output) / 1_000_000
```

Where `regular_input = input_total - cached_input - cache_write` and `output` already includes `reasoning`.
