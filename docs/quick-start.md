# TokenMeter — Quick Start (Windows, v1.0.0)

## 1. Requirements

| Component | Notes |
|---|---|
| Windows | Windows 10 1803+ / Windows 11 |
| WebView2 Runtime | Usually pre-installed on modern Windows 10/11 |
| Rust | stable + MSVC toolchain |
| Visual C++ Build Tools | Required for linking with Rust MSVC |
| Node.js | **≥ 22.2** (`package.json` engines; `tools/test-proxy-e2e.mjs` uses built-in `node:sqlite`, `tools/gen-icon.mjs` uses `zlib.crc32`) |
| pnpm | Package manager |

## 2. Development

```bash
pnpm install --frozen-lockfile
pnpm tauri dev    # starts Vite (http://localhost:1420) + debug Tauri 2 backend
```

## 3. Build & Package (Tauri 2)

> **Important:** `pnpm tauri build` enables `tauri/custom-protocol` automatically and embeds `dist/`. If you run `cargo build --release` **directly** (skipping `tauri build`) to produce a portable executable, you **must** pass `--features tauri/custom-protocol` — otherwise the app tries to load `http://localhost:1420` at runtime.

```bash
# Frontend type-check & production build
pnpm exec tsc --noEmit
pnpm build

# Package NSIS installer (Tauri 2 — no --features custom-protocol)
pnpm tauri build

# Build debug backend binary or standalone release portable binary (embeds dist/)
cargo build --manifest-path src-tauri/Cargo.toml
cargo build --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
```

| Artifact | Path |
|---|---|
| NSIS installer | `src-tauri\target\release\bundle\nsis\TokenMeter_1.0.0_x64-setup.exe` |
| Portable executable | `src-tauri\target\release\TokenMeter.exe` |

On restricted networks where Cargo cannot reach crates.io directly, run `powershell -ExecutionPolicy Bypass -File tools\build.ps1`, which tries normal `cargo fetch` first and falls back to the local `tools/registry-proxy.mjs` mirror proxy if needed.

## 4. Verification & Test Suite

```bash
# Pure-logic window geometry regression test (22 assertions, no Tauri needed)
node tools/test-window-geometry.cjs

# Rust unit tests for tm-core (SSE, 4-protocol usage, pricing)
cargo test --manifest-path src-tauri/crates/tm-core/Cargo.toml

# Rust unit tests for Tauri backend (storage v2, proxy headers/handlers, secrets, balance adapters)
cargo test --manifest-path src-tauri/Cargo.toml

# End-to-end local proxy test (starts mock upstream + token-meter.exe --proxy-only)
# Requires debug binary built first via `cargo build --manifest-path src-tauri/Cargo.toml`
node tools/test-proxy-e2e.mjs
```

Opt-in Windows Credential Manager integration test (skipped by default):

```bash
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored real_windows_credential_manager_roundtrip
```

## 5. First-Time Usage

```text
docked edge bar (22×130) ──hover──▶ overview card (320×400) ──click──▶ detail panel (400×640)
```

1. **Add a provider:** Expand the detail panel → **设置 (Settings) → 厂商 (Providers)** → pick one of the 16 built-in presets or add a custom upstream (`id`, `name`, `baseUrl`, `protocol`, `currency`, `injectStreamUsage`, optional `balanceAdapter`).
2. **Connect your AI tool:** Open the **接入 (Connect)** tab to copy the proxy URL or ready-made snippet:
   ```text
   http://127.0.0.1:17321/{tool}/{provider}
   ```
   Keep your real API key in the tool itself. Step-by-step instructions for Cline, Roo Code, Kilo Code, Continue, Cherry Studio, Chatbox, LobeChat, OpenCode, Aider, Zed, ZCode, `dsh`, Deep Code CLI, self-hosted Dify/n8n, and custom SDK scripts are in [integrations.md](integrations.md) / [integrations.ZH.md](integrations.ZH.md).
   > **Cursor and Windsurf are NOT supported** because their custom base URLs route through vendor clouds and cannot reach `127.0.0.1`.
3. **Optional official balance key:** For `deepseek`, `kimi`, `siliconflow`, or `openrouter`, open **设置 → 余额 Key** and save your read-only key. It is stored in Windows Credential Manager and never written to disk.
4. **Watch live usage:** Requests appear immediately in **请求流水 (Requests)** (with filtering and CSV export) and aggregate by currency in **概览 (Overview)**.
5. **Drag & dock:** Drag any panel edge; releasing within 32px of the left or right screen edge snaps it back to the vertical bar.
6. **System tray:** Left-click shows the main window; right-click opens Show / Hide / Quit.

## 6. Runtime Files

TokenMeter uses Tauri 2 standard OS directories:

| File | Location | Contents |
|---|---|---|
| `config.json` | `<app_config_dir>` (`%APPDATA%\com.tokenmeter.app\`) | Config v2: proxy port/enabled, providers, budget, retentionDays, balanceRefreshMinutes |
| `pricing_overrides.json` | `<app_config_dir>` (`%APPDATA%\com.tokenmeter.app\`) | Optional user pricing overrides (hot-reloaded by proxy) |
| `tokenmeter.db` | `<app_data_dir>` (`%APPDATA%\com.tokenmeter.app\` or `%LOCALAPPDATA%\com.tokenmeter.app\`) | SQLite v2: `requests` and `balance_snapshots` (90-day default retention) |

## 7. Standalone Proxy Mode

You can run the proxy engine without launching the desktop UI:

```bash
src-tauri\target\debug\token-meter.exe --proxy-only \
  --config path\to\config.json \
  --db path\to\tokenmeter.db \
  --pricing path\to\pricing_overrides.json \
  --port 17321
```

It prints `READY {"port":17321}` once listening and exits gracefully when stdin closes or `Ctrl-C` is received.

## 8. FAQ

**Q1: Do I still need `--features custom-protocol`?**
Not when using `pnpm tauri build` (it enables `tauri/custom-protocol` automatically and embeds `dist/`). However, if you invoke `cargo build --release` directly to build a standalone portable binary, pass `--features tauri/custom-protocol` — otherwise it tries to load `http://localhost:1420`.

**Q2: Port 17321 is already in use?**
Open **设置 → 通用**, change the proxy port, save, and restart the proxy (or inspect `proxyStatus.error` in the status badge).

**Q3: Why does a streaming OpenAI-compatible request show 0 tokens?**
Check that the provider has `injectStreamUsage: true` (default for `openai_chat`) so TokenMeter injects `stream_options.include_usage: true`. Some third-party gateways omit usage unless requested or do not report usage in streams.

**Q4: Why does a provider say `"该厂商未提供余额接口"`?**
TokenMeter only integrates official public read-only balance APIs (`deepseek`, `kimi`, `siliconflow`, `openrouter`). It does not scrape web consoles or store browser cookies.

**Q5: App exits immediately with WebView2 error `0x800700AA`?**
Delete the WebView2 cache folder `%LOCALAPPDATA%\com.tokenmeter.app` and relaunch.

**Q6: Regenerate the application icon?**
Run `node tools\gen-icon.mjs` (Node ≥ 22.2), then `pnpm tauri icon <path-to-icon>`.

## 9. Related Documents

- [../README.md](../README.md) — bilingual project overview & changelog
- [integrations.md](integrations.md) / [integrations.ZH.md](integrations.ZH.md) — tool setup guides
- [architecture.md](architecture.md) — architecture, proxy pipeline, window state machine
- [api-design.md](api-design.md) — proxy contract, 18 commands, 3 events, schemas
- [tech-stack.md](tech-stack.md) — dependencies, capabilities, design tokens
