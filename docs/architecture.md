# TokenMeter — Architecture (v1.0.0)

## 1. Scope and Design Goals

TokenMeter is a lightweight **local AI usage gateway + official balance dashboard** for Windows:

- Runs a loopback-only HTTP proxy (`127.0.0.1:{port}`, default `17321`) that forwards tool requests straight to upstream LLM APIs and records exact token usage, cache hits, reasoning tokens, latency, and cost in real time.
- Queries official read-only balance APIs for supported providers on a configurable interval (default 15 minutes), storing balance API keys exclusively in Windows Credential Manager.
- Renders a transparent, borderless, always-on-top, edge-docked desktop overlay with three states (`docked` → `hovering` → `expanded`).

**Explicitly excluded / out of scope:**
- Zero extra polling/probe chat requests (the legacy v0.1 `poller.rs`, `responsePath`, and XOR `crypto.rs` were removed).
- Tool API keys are **never stored** on disk or in SQLite (only `first3…last4` masks are recorded).
- **Cursor** and **Windsurf** are unsupported because their custom base URLs are routed through vendor cloud servers and cannot reach `127.0.0.1`.
- No embedded browser scraping or cookie harvesting for providers without official balance APIs.

## 2. System Data Flow

```text
  AI tools (Cline / Roo / Continue / OpenCode / Aider / Cherry Studio / SDK scripts / ...)
        │
        │  HTTP: http://127.0.0.1:17321/{tool}/{provider}/<rest>?<query>
        ▼
┌────────────────────── Rust backend (Tauri 2 + Tokio) ────────────────────────┐
│                                                                              │
│  proxy/ (axum 0.7 + reqwest 0.12)                                            │
│    ├─ headers.rs  strip host/accept-encoding/hop-by-hop, mask key,           │
│    │              inject stream_options.include_usage for openai_chat        │
│    ├─ handler.rs  stream SSE chunks straight through (zero full buffering),  │
│    │              feed chunks into tm-core UsageAccumulator, compute cost    │
│    └─ server.rs   ProxyManager + graceful shutdown on 127.0.0.1:{port}       │
│                                                                              │
│  tm-core (pure-logic crate: serde + serde_json)                              │
│    ├─ sse.rs      incremental SSE parser (cross-chunk line reassembly)       │
│    ├─ usage.rs    4-protocol parser & double-counting normalization          │
│    ├─ pricing.rs  per-1M-token glob pricing + cost calculation               │
│    └─ data/       embedded providers.json (16 presets) & pricing.json        │
│                                                                              │
│  balance/ + secrets.rs                                                       │
│    ├─ secrets.rs   Windows Credential Manager via keyring v3                 │
│    ├─ adapters.rs  DeepSeek, Kimi, SiliconFlow, OpenRouter                   │
│    └─ scheduler.rs periodic background refresh (default 15m, min 1m)         │
│                                                                              │
│  storage.rs  SQLite v2 (WAL): requests + balance_snapshots                   │
│  commands.rs 18 Tauri IPC commands                                           │
│  main.rs     single-instance, autostart, tray, --proxy-only CLI mode         │
└──────────────────────────┬─────────────────────────────────▲─────────────────┘
                           │ emit events                     │ invoke()
                           │ request-recorded                │
                           │ balances-updated                │
                           │ proxy-status                    │
                           ▼                                 │
┌─────────────────── Frontend (React 18 + WebView2) ─────────┴─────────────────┐
│  App.tsx          3-state window shell + event listeners + geometry sync     │
│  stores/useStore  Zustand state & IPC wrappers                               │
│  useWindowDrag    Tauri 2 onMoved + debounce drag & edge snapping            │
│  lib/             windowGeometry.ts (pure) + windowTauri.ts (apply/animate)  │
│  components/      FloatingBar / QuickInfo / DetailPanel (4 tabs) / Settings  │
└──────────────────────────────────────────────────────────────────────────────┘
```

## 3. Pure-Logic Crate: `src-tauri/crates/tm-core`

Zero runtime I/O dependencies (only `serde` and `serde_json`). Reused by both the proxy runtime and unit tests:

- **`sse.rs`**: Incremental `SseParser` that handles `\r\n`, `\n`, partial UTF-8/line splits across arbitrary TCP/chunk boundaries, `event:`, `data:`, and `[DONE]` markers.
- **`usage.rs`**: Parses non-streaming JSON and streaming SSE events into a unified `Usage { input, cached_input, cache_write, output, reasoning }` with a strict **no-double-counting contract**:
  - `input` **includes** `cached_input` and `cache_write`.
    - For `anthropic_messages`, `input_tokens` only reports uncached tokens, so `tm-core` normalizes `input = input_tokens + cache_read_input_tokens + cache_creation_input_tokens`.
  - `output` **includes** `reasoning`.
    - For `gemini`, `thoughtsTokenCount` is separate from `candidatesTokenCount`, so `tm-core` normalizes `output = candidatesTokenCount + thoughtsTokenCount`.
- **`pricing.rs`**: `PricingTable` with case-insensitive glob matching (`*` and `?`) against `model` ID and optional `provider` filter. Rates are **per 1M tokens** (`input`, `input_cache_hit`, `cache_write`, `output`). Missing `input_cache_hit` or `cache_write` falls back to `input`; missing `input` or `output` yields no cost (`None` → recorded as `0.0` in the rule's currency).
- **`data/providers.json` & `data/pricing.json`**: Embedded via `include_str!` (`DEFAULT_PROVIDERS_JSON` / `DEFAULT_PRICING_JSON`) with `updatedAt` and source URLs.

## 4. Local Proxy Pipeline (`src-tauri/src/proxy/`)

1. **`server.rs`**:
   - Binds Axum router strictly to `127.0.0.1:{port}` with two routes: `/:tool/:provider/*rest` and `/:tool/:provider`.
   - `ProxyManager` holds the running `ProxyHandle` behind a Tokio `Mutex` and supports graceful `restart(enabled, port, ctx)` using a `oneshot` shutdown channel.
2. **`headers.rs`**:
   - Strips `host`, `accept-encoding` (ensures uncompressed JSON/SSE for parsing), RFC 7230 hop-by-hop headers (plus any headers named in `Connection`), and `content-length` when the request body is rewritten.
   - Preserves authentication headers (`authorization`, `x-api-key`, `x-goog-api-key`, `anthropic-version`, etc.) verbatim.
   - Masks API keys to `first3…last4` (empty string if length ≤ 7) from `Authorization: Bearer`, `x-api-key`, `x-goog-api-key`, or `?key=` query param.
   - For valid JSON objects where `protocol == openai_chat`, `stream == true`, and `provider.inject_stream_usage == true`, injects `stream_options.include_usage = true` while preserving existing `stream_options` keys.
3. **`handler.rs`**:
   - Builds upstream URL via `build_upstream_url(base_url, rest, query)` preserving query strings verbatim.
   - Reads request body up to **64 MiB** to extract `model` / `stream` and optionally rewrite `stream_options`.
   - Extracts model ID from Gemini URL paths (`models/{model}:generateContent` / `:streamGenerateContent`) when not present in the JSON body.
   - **Streaming path**: For 2xx responses with `text/event-stream` (or streaming requests that are not `application/json`), wraps `upstream_resp.bytes_stream()` in `futures_util::stream::unfold`. Every chunk is forwarded immediately to the client **and** fed into `UsageAccumulator`. A `Drop` guard (`StreamRecorder`) guarantees recording even if the client disconnects early.
   - **Non-streaming / error path**: Reads the body, parses usage on 2xx or extracts a truncated error summary (max 500 chars) on non-2xx, persists to SQLite, and returns the upstream status code, headers, and body verbatim.
   - **Pricing resolution**: Hot-reloads `<app_config_dir>/pricing_overrides.json` whenever its modification time changes; override rules take precedence over embedded `pricing.json`.
   - **Side-channel errors**: Unknown provider returns `404 provider_not_found`; upstream connection failures return `502 proxy_upstream_error` (and are recorded in `requests`).

### Standalone `--proxy-only` Mode (`main.rs`)

For headless verification and E2E testing, launching the binary with:

```text
token-meter.exe --proxy-only --config <path> --db <path> [--pricing <path>] [--port <n>]
```

skips Tauri/WebView2 initialization, binds the real proxy listener (supports `--port 0`), prints `READY {"port":<bound>}` to stdout, and gracefully stops when stdin closes or `Ctrl-C` is received.

## 5. Balances & Secret Storage

- **`secrets.rs`**: Abstracts OS credential storage behind `SecretStore`. Production uses `KeyringSecretStore` backed by **Windows Credential Manager** (`keyring` v3, `windows-native`) under service name `"TokenMeter"` and account key `"balance:{provider_id}"`. Raw keys are never logged, returned to the frontend, or written to disk.
- **`balance/adapters.rs`**: Official read-only HTTP GET adapters using `Authorization: Bearer <key>` for `deepseek`, `kimi`, `siliconflow`, and `openrouter`. Any echoed API key in error responses is redacted with `[REDACTED]`.
- **`balance/scheduler.rs`**: Starts 5 seconds after launch and loops every `max(1, config.balanceRefreshMinutes)` minutes. Per-provider errors are collected without aborting other providers, snapshots are written to `balance_snapshots`, and `balances-updated` is emitted to the frontend.

## 6. Storage v2 & Configuration

All runtime files live in Tauri 2 OS-standard application directories (no migration from v1 `usage_data.db`):

| File | Directory | Purpose |
|---|---|---|
| `config.json` | `app_config_dir` | Config v2 (proxy settings, providers, budget, retentionDays, balanceRefreshMinutes). Corrupt files are backed up to `config.json.bak.<timestamp>` before resetting. |
| `pricing_overrides.json` | `app_config_dir` | Optional user pricing table overriding embedded `pricing.json`. |
| `tokenmeter.db` | `app_data_dir` | SQLite v2 database (WAL mode, `busy_timeout = 5000`, `foreign_keys = ON`). |

### SQLite Schema (`tokenmeter.db`)

- **`requests`**: `id`, `ts`, `tool`, `provider_id`, `model`, `key_mask`, `protocol`, `stream`, `status`, `latency_ms`, `input`, `cached_input`, `cache_write`, `output`, `reasoning`, `cost`, `currency`, `error`
  - Indexes: `idx_requests_ts(ts)`, `idx_requests_provider(provider_id)`, `idx_requests_tool(tool)`
- **`balance_snapshots`**: `id`, `ts`, `provider_id`, `currency`, `balance`, `raw_json`
  - Index: `idx_balance_provider_ts(provider_id, ts)`

On startup, `cleanup_older_than_days(config.retention_days)` deletes expired rows from both tables (default **90 days**).

## 7. Frontend Architecture

### 7.1 Three-State Overlay & Geometry

| State | Size (logical px) | Component | Notes |
|---|---|---|---|
| `docked` | `22 × 130` | `FloatingBar` | Vertical primary-currency spend, budget/activity edge bar, real status dot, multi-currency badge |
| `hovering` | `320 × 400` | `QuickInfo` | Today's per-currency totals, KPI strip (requests / tokens / cache hit rate / errors), Top 3 providers & tools, balances, relative last-request time (ticks every 5s) |
| `expanded` | `400 × 640` | `DetailPanel` | 4-tab layout: **概览 (Overview)**, **请求流水 (Requests)**, **接入 (Connect)**, **设置 (Settings)** |

- **Single geometry pipeline**: `edgeState` / `dockSide` → `computeTargetRect()` (`src/lib/windowGeometry.ts`, pure) → `animateToRect()` (`src/lib/windowTauri.ts`, 140ms `easeOutCubic`).
- **Work area clamping**: Subtracts taskbar margins using Chromium `screen.avail*` so panels are never clipped.
- **Hover debounce**: `HOVER_HIDE_DELAY = 260ms`, `HOVER_COOLDOWN = 420ms`, pointer must leave the docked bar before re-arming hover.

### 7.2 Drag & Edge Snapping (`src/hooks/useWindowDrag.ts`)

Tauri 2 replaces the legacy 400ms position-polling loop with native **`onMoved` event + debounce**:
1. Pointer down outside interactive controls captures the pointer.
2. Movement > `5px` subscribes to `app.onMoved(...)` and invokes `app.startDragging()`.
3. Each `onMoved` event resets the settle debounce (`DRAG_SETTLE_MS = 400ms`, shortened to `150ms` after a real `pointerup`).
4. On settle, distance to left/right edge < `SNAP_MARGIN = 32px` snaps and docks; otherwise clamps in place and expands out of `docked` if needed. A single re-check runs `520ms` later in case the OS finished moving late.

### 7.3 Four-Tab Detail Panel & In-Panel Settings

- **OverviewTab**: Time range switcher (`today` / `7d` / `30d`), currency-safe totals, custom SVG `StackedBarChart` (input / output / cache / reasoning), breakdowns by tool, provider, and model, and balance cards.
- **RequestsTab**: Live stream insertion from `request-recorded`, cursor pagination (`before`), filters by provider/tool, RFC 4180 CSV export.
- **ConnectTab**: Live proxy status, copyable `http://127.0.0.1:{port}/{tool}/{provider}` URLs and config snippets (`src/utils/snippets.ts`), link to integration guides.
- **SettingsTab** (4 sub-sections, replacing the old child window):
  - `ProvidersSection`: in-panel add/edit/delete provider form with 16 built-in presets.
  - `BalanceKeysSection`: save/clear read-only balance keys in Windows Credential Manager and manual refresh.
  - `PricingSection`: edit and save `pricing_overrides.json`.
  - `GeneralSection`: proxy enable/port + restart, daily budget + currency, retention days, balance refresh interval, and autostart toggle.

### 7.4 State & Events (`src/stores/useStore.ts`)

All IPC calls and event subscriptions are centralized in Zustand. Errors surface in `ErrorBanner` / `ToastBanner`, and the root is wrapped in `ErrorBoundary`.
