# TokenMeter

> **English** · [中文](#中文说明)

A lightweight **local AI usage gateway + official balance dashboard** packaged as a transparent, edge-docked Windows desktop overlay (Tauri 2 + Rust + React).

TokenMeter runs a local HTTP proxy strictly on `127.0.0.1` (default port `17321`). Point your AI editors, CLI tools, desktop clients, or scripts at the local proxy URL to capture **real** token usage, cache hits, reasoning tokens, latency, and estimated cost across every request — with **zero extra polling requests** and **without storing your tool API keys**.

---

## Features

| Capability | Description |
|---|---|
| Local usage proxy (`127.0.0.1`) | Routes `http://127.0.0.1:17321/{tool}/{provider}/<rest>` to the configured upstream, preserving query parameters and passing upstream status codes/errors verbatim |
| Multi-protocol parsing (`tm-core`) | `openai_chat`, `openai_responses`, `anthropic_messages`, and `gemini` — handles both non-streaming JSON and **zero-buffer streaming SSE** responses with cross-chunk line reassembly |
| Auto `include_usage` injection | For `openai_chat` streaming requests (when `injectStreamUsage` is enabled), automatically injects `stream_options.include_usage: true` while preserving existing options |
| Per-1M-token pricing | Glob-matched pricing rules (`input`, `input_cache_hit`, `cache_write`, `output`, `currency`) with user overrides; amounts stay strictly separated by currency (never sums USD + CNY) |
| Official balance dashboard | Read-only balance adapters for **DeepSeek**, **Kimi (Moonshot)**, **SiliconFlow**, and **OpenRouter** with periodic background refresh (default 15 min) |
| Edge-docked 3-state overlay | Transparent, borderless, always-on-top, hidden from taskbar: **22×130 vertical bar** (today's spend + budget/status bar) → **hover card** (per-currency totals, Top 3 tools & providers, balances, last request time) → **4-tab detail panel** (Overview, Requests, Connect, Settings) |
| Desktop integration | Tauri 2 system tray, single-instance guard, launch at startup (`tauri-plugin-autostart`), `onMoved`-debounced drag & edge snapping, strict CSP & minimal capabilities |
| Local SQLite v2 persistence | WAL-mode `tokenmeter.db` storing `requests` and `balance_snapshots` with automatic 90-day retention cleanup and RFC 4180 CSV export |

## Quick Start with the Proxy

1. Launch TokenMeter and open the **Settings → Providers** tab to enable or add a provider (16 built-in presets are included).
2. In your AI tool, set its custom Base URL to:

```text
http://127.0.0.1:17321/{tool}/{provider}
```

   - `{tool}`: any short lowercase label for grouping requests in TokenMeter (e.g., `cline`, `roo`, `aider`, `script`).
   - `{provider}`: the provider ID configured in TokenMeter (e.g., `deepseek`, `kimi`, `openrouter`, `openai`, `anthropic`).
   - Keep your **real API key** inside the tool itself.

3. **Concrete example (OpenAI SDK / `curl` against DeepSeek):**

```bash
curl http://127.0.0.1:17321/script/deepseek/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -d '{
    "model": "deepseek-chat",
    "stream": true,
    "messages": [{"role": "user", "content": "Hello"}]
  }'
```

   TokenMeter forwards this request to `https://api.deepseek.com/v1/chat/completions`, injects `stream_options.include_usage: true`, streams SSE chunks straight through without buffering, records tokens/cost/latency under tool `script` and provider `deepseek`, and pushes a live `request-recorded` event to the UI.

## Supported Protocols

| Protocol ID | Typical Endpoints | Usage Fields Parsed |
|---|---|---|
| `openai_chat` | `/v1/chat/completions` | `prompt_tokens`, `completion_tokens`, `prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens`, DeepSeek `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` |
| `openai_responses` | `/v1/responses` | `response.completed` event: `usage.input_tokens`, `output_tokens`, `input_tokens_details.cached_tokens` |
| `anthropic_messages` | `/v1/messages` | `message_start.message.usage` + `message_delta.usage` (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`) — normalized so `input` includes cached/write tokens |
| `gemini` | `/v1beta/models/*:generateContent` / `:streamGenerateContent` | `usageMetadata.promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount` — normalized so `output` includes reasoning/thoughts tokens |

## Official Balance Adapters

Balance queries are strictly read-only and run on a configurable interval (default 15 minutes):

| Adapter ID | Provider | Official Endpoint | Currency |
|---|---|---|---|
| `deepseek` | DeepSeek | `GET https://api.deepseek.com/user/balance` | `CNY` (preferred) / `USD` |
| `kimi` | Kimi (Moonshot) | `GET https://api.moonshot.cn/v1/users/me/balance` | `CNY` |
| `siliconflow` | SiliconFlow | `GET https://api.siliconflow.cn/v1/user/info` | `CNY` |
| `openrouter` | OpenRouter | `GET https://openrouter.ai/api/v1/credits` | `USD` (`total_credits - total_usage`) |

Providers without a public balance API display `"该厂商未提供余额接口"` (no scraping or embedded browser cookies).

## Supported Tools & Integrations

Works with tools that allow a custom `http://127.0.0.1` base URL:

- **IDE extensions / editors**: Cline, Roo Code, Kilo Code, Continue, Zed
- **Desktop / web clients**: Cherry Studio, Chatbox, LobeChat (desktop/local)
- **CLI / agents / harnesses**: OpenCode, Aider, ZCode, DeepSeek Harness (`dsh`), Deep Code CLI
- **Self-hosted workflows & scripts**: Dify (self-hosted), n8n (self-hosted), custom OpenAI / Anthropic / Gemini SDK scripts

> **Not supported:** **Cursor** and **Windsurf** — their custom base URLs are routed through vendor cloud servers and cannot reach `127.0.0.1` on your machine.

See the complete step-by-step setup guides:
- English: [docs/integrations.md](docs/integrations.md)
- 中文: [docs/integrations.ZH.md](docs/integrations.ZH.md)

Built-in provider presets and reference pricing live in `src-tauri/crates/tm-core/data/providers.json` and `src-tauri/crates/tm-core/data/pricing.json` (16 presets including DeepSeek, Kimi, Zhipu GLM OpenAI & Anthropic, Alibaba DashScope, SiliconFlow, Volcengine Ark, MiniMax, Xiaomi MiMo, OpenAI, Anthropic, Google Gemini OpenAI-compatible, OpenRouter, xAI, Mistral, and Groq).

## Security Model

- **Zero storage of tool API keys:** The local proxy forwards `Authorization`, `x-api-key`, and `x-goog-api-key` headers directly upstream in memory. Only a masked fingerprint (`first3…last4`, e.g. `sk-…abcd`) is recorded in SQLite `requests.key_mask`; keys ≤ 7 characters are omitted entirely.
- **OS-native secret storage for balance keys:** Optional read-only balance API keys are stored exclusively in **Windows Credential Manager** via `keyring` v3 (`windows-native`). They are never written to `config.json`, SQLite, or logs (no plaintext or XOR obfuscation).
- **Loopback-only binding:** The Axum proxy binds exclusively to `127.0.0.1:{port}` and never exposes a LAN interface.
- **Minimal Tauri 2 permissions & CSP:** Capabilities in `src-tauri/capabilities/default.json` grant only required window/event/autostart permissions, paired with a strict Content Security Policy.

## Build, Package & Test (Tauri 2)

Requirements: Windows 10/11 + WebView2 Runtime + Rust (stable, MSVC) + Node.js ≥ 22.2 + pnpm.

> **Important (Tauri 2):** `pnpm tauri build` enables `tauri/custom-protocol` automatically and embeds `dist/`. If you run `cargo build --release` **directly** (skipping the Tauri CLI) to produce a portable executable, you **must** pass `--features tauri/custom-protocol` — otherwise the app tries to load `http://localhost:1420` at runtime.

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Development (Vite on :1420 + debug backend with hot reload)
pnpm tauri dev

# Frontend type-check & production build
pnpm exec tsc --noEmit
pnpm build

# Package NSIS installer (no --features custom-protocol needed)
pnpm tauri build

# Build debug backend binary (loads devUrl :1420) or standalone release portable binary (embeds dist/)
cargo build --manifest-path src-tauri/Cargo.toml
cargo build --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
```

### Verification & Tests

```bash
# Pure-logic geometry regression test (22 assertions)
node tools/test-window-geometry.cjs

# Rust unit tests: parser/pricing crate & Tauri backend
cargo test --manifest-path src-tauri/crates/tm-core/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml

# Real end-to-end proxy test (launches mock upstream + token-meter.exe --proxy-only)
node tools/test-proxy-e2e.mjs
```

Build outputs:
- Installer: `src-tauri\target\release\bundle\nsis\TokenMeter_1.0.0_x64-setup.exe`
- Portable binary: `src-tauri\target\release\TokenMeter.exe`

## Project Layout

```text
TokenMeter/
├── src/                           # Frontend: React 18 + TypeScript + Tailwind + Zustand
│   ├── App.tsx                    # 3-state window shell & event subscriptions
│   ├── layout.ts                  # Sizes, snapping, hover cooldown, slide duration
│   ├── types.ts                   # IPC & event TypeScript contracts
│   ├── hooks/useWindowDrag.ts     # Tauri 2 onMoved-debounced drag & edge snap
│   ├── lib/                       # windowGeometry.ts (pure) / windowTauri.ts
│   ├── utils/                     # money.ts / snippets.ts
│   ├── stores/useStore.ts         # Zustand state + Tauri invoke wrappers
│   └── components/                # FloatingBar / QuickInfo / DetailPanel / 4 tabs / settings
├── src-tauri/                     # Backend: Rust + Tauri 2
│   ├── crates/tm-core/            # Pure-logic SSE parser, 4-protocol usage, pricing + data/*.json
│   ├── src/
│   │   ├── main.rs                # Tray, single-instance, autostart, --proxy-only CLI
│   │   ├── commands.rs            # 18 Tauri IPC commands
│   │   ├── models.rs              # Config v2, DTOs, AppState
│   │   ├── storage.rs             # SQLite v2 (requests, balance_snapshots)
│   │   ├── secrets.rs             # Windows Credential Manager (keyring v3)
│   │   ├── proxy/                 # Axum 0.7 local streaming proxy (handler/headers/server)
│   │   └── balance/               # 4 official balance adapters + periodic scheduler
│   ├── capabilities/default.json  # Tauri 2 minimal permissions
│   ├── tauri.conf.json
│   └── Cargo.toml
├── tools/                         # test-window-geometry.cjs / mock-upstream.mjs / test-proxy-e2e.mjs / gen-icon.mjs
├── docs/                          # Architecture, API, quick start, tech stack, integrations
├── .github/workflows/ci.yml       # Windows CI pipeline
└── LICENSE                        # MIT
```

## Documentation

- [docs/integrations.md](docs/integrations.md) / [docs/integrations.ZH.md](docs/integrations.ZH.md) — tool-by-tool proxy setup & compatibility matrix
- [docs/quick-start.md](docs/quick-start.md) — prerequisites, build/packaging (Tauri 2), usage, FAQ
- [docs/architecture.md](docs/architecture.md) — module architecture, proxy pipeline, window state machine, storage v2
- [docs/api-design.md](docs/api-design.md) — proxy HTTP contract, 18 Tauri commands, 3 events, config v2 schema
- [docs/tech-stack.md](docs/tech-stack.md) — exact dependencies, capabilities, Tailwind design tokens
- [docs/third-party-licenses.md](docs/third-party-licenses.md) — third-party dependency licenses

## Changelog

### v1.0.0

Complete rewrite from the polling-probe v0.1.0 to a **local AI usage gateway + official balance dashboard**:

- **Replaced polling with a local streaming proxy** (`axum 0.7` + `reqwest 0.12` on `127.0.0.1:17321/{tool}/{provider}`): zero extra API spend, captures real usage across tools, zero-buffer SSE streaming, automatic `stream_options.include_usage` injection, `--proxy-only` mode for E2E testing.
- **Added pure-logic `tm-core` crate**: incremental SSE parser, 4-protocol usage normalization (`openai_chat`, `openai_responses`, `anthropic_messages`, `gemini`), per-1M-token glob pricing with cache-hit/cache-write rates, 16 built-in provider presets & reference pricing JSONs.
- **Removed legacy insecure components**: deleted `poller.rs`, `responsePath`, chat-probe connection tests, and XOR `crypto.rs`.
- **Official balance adapters + Windows Credential Manager**: read-only balance queries for DeepSeek, Kimi, SiliconFlow, and OpenRouter using `keyring` v3 (`windows-native`).
- **Upgraded to Tauri 2**: migrated tray, `tauri-plugin-single-instance`, `tauri-plugin-autostart`, minimal `capabilities/default.json`, `tauri build` enables `tauri/custom-protocol` automatically (standalone `cargo build --release` still passes `--features tauri/custom-protocol`), switched drag settlement from 400ms polling to `onMoved` + debounce.
- **Redesigned UI & storage v2**: Obsidian glass design tokens, real status indicators, vertical spend on the 22×130 edge bar, currency-safe aggregations, 4-tab detail panel (Overview, Requests with live updates & CSV export, Connect with copyable URLs/snippets, Settings with in-panel provider editor), custom SVG stacked bar chart, SQLite v2 (`requests` + `balance_snapshots`) in OS app dirs.
- **Added Windows CI workflow** (`.github/workflows/ci.yml`), `tools/mock-upstream.mjs`, and `tools/test-proxy-e2e.mjs`.

### v0.1.0

- Initial Tauri 1.x release with edge-docked 3-state overlay, polling-based usage probe, SQLite history, and NSIS installer.

## License

[MIT](LICENSE) (third-party components: [docs/third-party-licenses.md](docs/third-party-licenses.md))

---

# 中文说明

轻量级 **本地 AI 用量网关 + 官方余额看板**，采用透明贴边 Windows 桌面悬浮窗形态（Tauri 2 + Rust + React）。

TokenMeter 仅在本机 `127.0.0.1` 启动 HTTP 代理（默认端口 `17321`）。将你的 AI 编辑器、CLI 工具、桌面客户端或自写脚本的 Base URL 指向本地代理，即可实时精确统计每次真实请求的 Token 用量、缓存命中、推理 Token、延迟与预估费用——**不产生额外轮询费用**，且**代理不保存工具 API Key**。

## 核心特性

| 能力 | 说明 |
|---|---|
| 本地用量代理（`127.0.0.1`） | 将 `http://127.0.0.1:17321/{tool}/{provider}/<rest>` 转发至上游，保留查询参数，原样透传状态码与错误响应 |
| 四协议流式解析（`tm-core`） | 支持 `openai_chat`、`openai_responses`、`anthropic_messages`、`gemini`；兼容非流式 JSON 与**零缓冲 SSE 流式响应**（自动拼接跨 chunk 半行） |
| 自动注入 `include_usage` | 对开启 `injectStreamUsage` 的 `openai_chat` 流式请求自动补齐 `stream_options.include_usage: true`，保留已有字段 |
| 每百万 Token 计价 | 支持模型 ID glob 匹配与 `input` / `input_cache_hit` / `cache_write` / `output` 分项计价，支持本地覆盖表；严格按币种分开展示（绝不把 USD 与 CNY 相加） |
| 官方余额看板 | 只读余额适配器覆盖 **DeepSeek**、**Kimi（月之暗面）**、**SiliconFlow**、**OpenRouter**，默认每 15 分钟后台刷新 |
| 三态贴边悬浮窗 | 透明、无边框、置顶、不进任务栏：**22×130 竖条**（竖排今日花费 + 预算/状态条）→ **悬浮卡**（分币种总计、工具/厂商 Top 3、余额、最近请求时间）→ **四标签详情面板**（概览、请求流水、接入、设置） |
| 桌面集成 | Tauri 2 系统托盘、单实例、开机自启（`tauri-plugin-autostart`）、基于 `onMoved` 防抖的拖动与边缘吸附、严格 CSP 与最小化 capabilities |
| SQLite v2 持久化 | WAL 模式 `tokenmeter.db`（`requests` + `balance_snapshots`），启动自动清理超期数据（默认 90 天），支持 RFC 4180 CSV 导出 |

## 代理快速上手

1. 启动 TokenMeter，在 **设置 → 厂商** 中启用或新增厂商（内置 16 个常用预设）。
2. 将 AI 工具的自定义 Base URL 改为：

```text
http://127.0.0.1:17321/{tool}/{provider}
```

   - `{tool}`：用于分组统计的简短小写标识（如 `cline`、`roo`、`aider`、`script`）。
   - `{provider}`：在 TokenMeter 中配置的厂商 ID（如 `deepseek`、`kimi`、`openrouter`、`openai`、`anthropic`）。
   - 真实的 API Key 仍保留在工具自身配置中。

3. **示例（使用 `curl` 经由代理调用 DeepSeek）：**

```bash
curl http://127.0.0.1:17321/script/deepseek/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -d '{
    "model": "deepseek-chat",
    "stream": true,
    "messages": [{"role": "user", "content": "你好"}]
  }'
```

   请求会被流式转发至 `https://api.deepseek.com/v1/chat/completions`，自动注入 `stream_options.include_usage: true`，边转发边解析用量并写入 SQLite，随后通过 `request-recorded` 事件实时推送到界面。

## 支持的协议与余额适配器

- **协议**：`openai_chat`、`openai_responses`、`anthropic_messages`、`gemini`（详见英文表或 [docs/api-design.md](docs/api-design.md)）。
- **官方只读余额接口**：`deepseek`（`/user/balance`）、`kimi`（`/v1/users/me/balance`）、`siliconflow`（`/v1/user/info`）、`openrouter`（`/api/v1/credits`）。未提供公开余额接口的厂商显示“该厂商未提供余额接口”。

## 支持的工具与接入文档

支持可配置 `http://127.0.0.1` 自定义 Base URL 的工具：Cline、Roo Code、Kilo Code、Continue、Cherry Studio、Chatbox、LobeChat（桌面/本地）、OpenCode、Aider、Zed、ZCode、DeepSeek Harness（`dsh`）、Deep Code CLI、本地自部署 Dify / n8n，以及 OpenAI / Anthropic / Gemini SDK 自写脚本。

> **明确不支持**：**Cursor**、**Windsurf**（自定义 Base URL 经厂商云端转发，无法连接本机 `127.0.0.1`）。

完整接入步骤与兼容性矩阵：
- 中文：[docs/integrations.ZH.md](docs/integrations.ZH.md)
- 英文：[docs/integrations.md](docs/integrations.md)

## 安全模型

- **代理不保存工具 API Key**：仅在内存中透传 `Authorization` / `x-api-key` / `x-goog-api-key` 请求头，SQLite 仅保存打码指纹 `key_mask`（前 3 位 + `…` + 后 4 位，长度 ≤ 7 不记录）。
- **余额 Key 存入 Windows 凭据管理器**：通过 `keyring` v3（`windows-native`）安全存储，不写入 `config.json`、SQLite 或日志，彻底移除旧版 XOR 混淆。
- **仅监听本机回环**：代理严格绑定 `127.0.0.1:{port}`，不对局域网开放。
- **最小权限与严格 CSP**：遵循 Tauri 2 `capabilities/default.json` 最小权限配置。

## 构建与测试（Tauri 2）

环境要求：Windows 10/11 + WebView2 Runtime + Rust（stable，MSVC）+ Node.js ≥ 22.2 + pnpm。

> **注意（Tauri 2）**：`pnpm tauri build` 会自动启用 `tauri/custom-protocol` 并内嵌前端 `dist/`；但如果**跳过 Tauri CLI 直接使用 `cargo build --release`** 编译免安装版，仍必须加上 `--features tauri/custom-protocol`，否则运行时会尝试加载 `http://localhost:1420` 并报错“无法访问此页面”。

```bash
pnpm install --frozen-lockfile
pnpm tauri dev                                                      # 开发调试
pnpm exec tsc --noEmit && pnpm build                                # 类型检查与前端构建
pnpm tauri build                                                    # 打包 NSIS 安装包
node tools/test-window-geometry.cjs                                 # 窗口几何回归测试（22 项断言）
cargo test --manifest-path src-tauri/crates/tm-core/Cargo.toml      # tm-core 单元测试
cargo test --manifest-path src-tauri/Cargo.toml                     # 后端单元测试
cargo build --manifest-path src-tauri/Cargo.toml                    # 编译调试后端
cargo build --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml  # 单独编译免安装版（内嵌 dist）
node tools/test-proxy-e2e.mjs                                       # 代理端到端测试
```

产物路径：
- 安装包：`src-tauri\target\release\bundle\nsis\TokenMeter_1.0.0_x64-setup.exe`
- 便携版：`src-tauri\target\release\TokenMeter.exe`

## v1.0.0 更新摘要

从 v0.1.0“定时轮询探测”全面重构为“**本地 AI 用量网关 + 官方余额看板**”：

- 新增本地流式代理（`axum 0.7` + `reqwest 0.12`，`127.0.0.1:17321/{tool}/{provider}`）与 `--proxy-only` 模式；
- 新增纯逻辑 `tm-core` crate（增量 SSE、四协议归一化、每百万 Token glob 计价、16 个厂商预设与参考价格表）；
- 删除旧版 `poller.rs`、`responsePath`、发 chat 的测试连接及 XOR `crypto.rs`；
- 新增 Windows 凭据管理器（`keyring` v3）与 DeepSeek / Kimi / SiliconFlow / OpenRouter 四个只读余额适配器；
- 升级至 Tauri 2（托盘、单实例、开机自启插件、最小化 capabilities、`onMoved` 防抖拖动）；
- 全面重做三态 UI、四标签详情面板、手写 SVG 柱状图、分币种汇总与 SQLite v2 存储；
- 新增 `.github/workflows/ci.yml` 与代理端到端测试套件。

## 许可证

[MIT](LICENSE)（第三方组件见 [docs/third-party-licenses.md](docs/third-party-licenses.md)）
