# TokenMeter — Documentation

> **English** · [中文](#文档说明)

TokenMeter v1.0.0 is a **local AI usage gateway + official balance dashboard** packaged as a transparent, edge-docked Windows desktop overlay (Tauri 2 + Rust + React). For an overview of the project, see the repository root [README.md](../README.md).

## Documents

| Document | Contents |
|---|---|
| [integrations.md](integrations.md) | Tool-by-tool proxy setup & compatibility matrix (English) |
| [integrations.ZH.md](integrations.ZH.md) | 工具接入指南与兼容性矩阵（中文） |
| [quick-start.md](quick-start.md) | Environment, Tauri 2 build/packaging, proxy usage, tests, FAQ |
| [architecture.md](architecture.md) | Module breakdown, proxy/balance pipelines, window state machine, SQLite v2 |
| [api-design.md](api-design.md) | Proxy HTTP contract, 18 Tauri commands, 3 events, config v2 schema, pricing |
| [tech-stack.md](tech-stack.md) | Exact dependency list, Tauri 2 capabilities, Tailwind design tokens |
| [config.example.json](config.example.json) | Sample `config.json` v2 configuration |
| [third-party-licenses.md](third-party-licenses.md) | Third-party dependency licenses (v1.0.0) |

## Project at a Glance

- **Desktop framework**: Tauri 2 (Rust), Windows only (WebView2); transparent, borderless, always-on-top, `skipTaskbar` overlay
- **Local proxy**: `axum 0.7` + `reqwest 0.12` (`stream`, `json`, `rustls-tls`) bound strictly to `127.0.0.1` (default port `17321`)
- **Pure-logic engine**: `src-tauri/crates/tm-core` — incremental SSE parser, 4-protocol usage normalization, per-1M-token glob pricing, 16 built-in provider presets
- **Balances & secrets**: Windows Credential Manager (`keyring` v3, `windows-native`) + 4 official read-only balance adapters (DeepSeek, Kimi, SiliconFlow, OpenRouter)
- **Frontend**: React 18 + TypeScript 5 + Vite 4 + Tailwind CSS 3 + Zustand 4 + custom SVG charts
- **Persistence**: OS app dirs — `config.json` (v2), optional `pricing_overrides.json`, and SQLite v2 `tokenmeter.db` (`requests`, `balance_snapshots`)
- **Unsupported tools**: Cursor and Windsurf (cloud-routed custom base URLs cannot reach `127.0.0.1`)

---

# 文档说明

TokenMeter v1.0.0 是一个以透明贴边 Windows 桌面悬浮窗形态运行的 **本地 AI 用量网关 + 官方余额看板**（Tauri 2 + Rust + React）。项目概览见仓库根目录 [README.md](../README.md)。

## 文档列表

| 文档 | 内容 |
|---|---|
| [integrations.ZH.md](integrations.ZH.md) | 工具接入指南与兼容性矩阵（中文） |
| [integrations.md](integrations.md) | Tool-by-tool proxy setup & compatibility matrix（英文） |
| [quick-start.md](quick-start.md) | 环境要求、Tauri 2 构建与打包、代理使用、测试与 FAQ |
| [architecture.md](architecture.md) | 模块划分、代理与余额流水线、窗口状态机、SQLite v2 |
| [api-design.md](api-design.md) | 代理 HTTP 契约、18 个 Tauri 命令、3 个事件、config v2 schema、计价规则 |
| [tech-stack.md](tech-stack.md) | 真实依赖清单、Tauri 2 capabilities、Tailwind 视觉规范 |
| [config.example.json](config.example.json) | `config.json` v2 配置示例 |
| [third-party-licenses.md](third-party-licenses.md) | 第三方依赖许可证（v1.0.0） |

## 项目概览

- **桌面框架**：Tauri 2（Rust），仅 Windows（WebView2）；主窗口透明、无边框、置顶、不进任务栏
- **本地代理**：`axum 0.7` + `reqwest 0.12`（`stream`、`json`、`rustls-tls`），仅监听 `127.0.0.1`（默认端口 `17321`）
- **纯逻辑引擎**：`src-tauri/crates/tm-core` — 增量 SSE 解析器、四协议用量归一化、每百万 Token glob 计价、16 个内置厂商预设
- **余额与安全**：Windows 凭据管理器（`keyring` v3，`windows-native`）+ 4 个官方只读余额适配器（DeepSeek、Kimi、SiliconFlow、OpenRouter）
- **前端**：React 18 + TypeScript 5 + Vite 4 + Tailwind CSS 3 + Zustand 4 + 手写 SVG 图表
- **持久化**：系统应用目录 — `config.json`（v2）、可选 `pricing_overrides.json`、SQLite v2 `tokenmeter.db`（`requests`、`balance_snapshots`）
- **明确不支持**：Cursor 与 Windsurf（其自定义 Base URL 经云端转发，无法连接本机 `127.0.0.1`）
