# TokenMeter — Tech Stack (v1.0.0)

## 1. Overview

| Layer | Technology | Version (from manifests) |
|---|---|---|
| Desktop framework | Tauri 2 (Rust) | `tauri` 2 / `tauri-build` 2 |
| Local HTTP proxy | Axum + Reqwest | `axum` 0.7 / `reqwest` 0.12 (`stream`, `json`, `rustls-tls`) |
| Core parsing engine | `tm-core` (workspace crate) | `1.0.0` (`serde`, `serde_json` only) |
| Secret storage | Windows Credential Manager | `keyring` 3 (`windows-native`) |
| Storage | SQLite (`rusqlite`, bundled) | `0.31` (WAL mode) |
| Frontend | React + TypeScript | `react` ^18.2.0 / `typescript` ^5.2.0 |
| Styling & charts | Tailwind CSS + custom SVG | `tailwindcss` ^3.3.0 (no chart library) |
| Build tool | Vite | `vite` ^4.5.0 |
| State management | Zustand | `zustand` ^4.4.0 |
| Tauri JS API / CLI | `@tauri-apps/api` / `@tauri-apps/cli` | `^2` / `^2` |
| Platform | Windows 10/11 (WebView2) | Node.js ≥ 22.2 for scripts & E2E tests |

## 2. Frontend Dependencies (`package.json`)

| Package | Version | Purpose |
|---|---|---|
| `@tauri-apps/api` | `^2` | `invoke`, event listeners, Tauri 2 window API (`onMoved`, `startDragging`, etc.) |
| `react` / `react-dom` | `^18.2.0` | UI rendering |
| `zustand` | `^4.4.0` | Global store (config, overview, requests, balances, proxyStatus, edgeState) |
| Dev dependencies | — | `@tauri-apps/cli@^2`, `typescript@^5.2.0`, `vite@^4.5.0`, `@vitejs/plugin-react@^4.0.0`, `tailwindcss@^3.3.0`, `postcss@^8.4.0`, `autoprefixer@^10.4.0`, `@types/react`, `@types/react-dom`, `@esbuild/win32-x64@0.18.20` |

Scripts: `dev` (`vite`), `build` (`tsc && vite build`), `preview` (`vite preview`), `test:geometry` (`node tools/test-window-geometry.cjs`), `tauri` (`tauri`).

**Deliberately omitted:** third-party UI component libraries, chart libraries (`StackedBarChart.tsx` is hand-written SVG), client routers, and runtime telemetry.

## 3. Rust Dependencies

### Main crate (`src-tauri/Cargo.toml`, `v1.0.0`)

| Crate | Version / Features | Purpose |
|---|---|---|
| `tm-core` | path `crates/tm-core` | SSE parser, 4-protocol usage extraction, per-1M-token pricing, embedded presets |
| `tauri` | `2` (`tray-icon`, `image-png`) | Desktop runtime & system tray |
| `tauri-build` | `2` | Build-time schema validation & frontend asset embedding |
| `tauri-plugin-single-instance` | `2` | Single-instance guard (replaces legacy hand-rolled Win32 mutex/event) |
| `tauri-plugin-autostart` | `2` | Launch at startup (replaces legacy `winreg`) |
| `axum` | `0.7` | Local HTTP proxy server on `127.0.0.1` |
| `reqwest` | `0.12` (`default-features = false`, `stream`, `json`, `rustls-tls`) | Streaming proxy forwarding & balance API calls |
| `futures-util` | `0.3` | `StreamExt` / `stream::unfold` zero-buffer SSE forwarding |
| `keyring` | `3` (`windows-native`) | Windows Credential Manager storage for balance keys |
| `tokio` | `1` (`full`) | Async runtime |
| `rusqlite` | `0.31` (`bundled`) | SQLite v2 persistence (ships bundled SQLite source) |
| `serde` / `serde_json` | `1.0` | Config, IPC, and JSON payload serialization |
| `chrono` | `0.4` (`serde`) | Local-timezone day boundaries & timestamps |
| `uuid` | `1` (`v4`) | Isolated temp DB/test identifiers |
| `log` / `env_logger` | `0.4` / `0.10` | Structured runtime logging (defaults to `info`) |

### Pure-logic crate (`src-tauri/crates/tm-core/Cargo.toml`, `v1.0.0`)

Only `serde = "1.0"` (`derive`) and `serde_json = "1.0"`. Zero network, filesystem, or OS dependencies.

## 4. Tauri 2 Configuration & Capabilities

**`src-tauri/tauri.conf.json`**

| Setting | Value |
|---|---|
| `productName` / `version` / `identifier` | `TokenMeter` / `1.0.0` / `com.tokenmeter.app` |
| Main window | `label: "main"`, `22 × 130`, `resizable: false`, `transparent: true`, `decorations: false`, `alwaysOnTop: true`, `skipTaskbar: true` |
| CSP | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src ipc: http://ipc.localhost; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'` |
| Build | `beforeDevCommand: pnpm dev`, `beforeBuildCommand: pnpm build`, `devUrl: http://localhost:1420`, `frontendDist: ../dist` |
| Bundle | `active: true`, `targets: ["nsis"]`, icons in `src-tauri/icons/` |

**`src-tauri/capabilities/default.json`** (minimal permissions for window `"main"`):

- Events: `core:event:allow-listen`, `core:event:allow-unlisten`
- Window: `allow-show`, `allow-hide`, `allow-close`, `allow-set-focus`, `allow-unminimize`, `allow-set-size`, `allow-set-position`, `allow-start-dragging`, `allow-outer-position`, `allow-inner-size`, `allow-scale-factor`, `allow-current-monitor`
- Autostart: `autostart:allow-enable`, `autostart:allow-disable`, `autostart:allow-is-enabled`

No HTTP, shell, filesystem, or child-window permissions are granted to the WebView.

> **Build note:** Tauri 2 **does NOT require `--features custom-protocol`**.

## 5. Design Tokens (`tailwind.config.js`)

Obsidian glass theme with fixed semantic colors reused across every tab, badge, and chart:

| Token | Hex | Meaning |
|---|---|---|
| `surface.base` / `panel` / `card` / `well` | `#0A0E15` / `#0F1520` / `#141B29` / `#0C111B` | Layered translucent surfaces |
| `token.input` | `#38BDF8` | Input / prompt tokens |
| `token.output` | `#A78BFA` | Output / completion tokens |
| `token.cache` | `#34D399` | Cached input / cache hit |
| `token.reasoning` | `#FB923C` | Reasoning / thinking tokens |
| `cost` | `#FBBF24` | Monetary spend |
| `status.ok` / `warn` / `error` / `idle` | `#34D399` / `#FBBF24` / `#F87171` / `#64748B` | Live proxy, balance & budget state |

Typography: `Segoe UI Variable Text` / `Segoe UI` for UI, `JetBrains Mono` / `Cascadia Mono` / `Consolas` (with `tabular-nums`) for amounts, tokens, and URLs.

## 6. CI & Tooling

- **`.github/workflows/ci.yml`**: Windows CI pipeline running frontend type-check/build, geometry tests, `tm-core` & backend Rust tests, backend build, and proxy E2E tests.
- **`tools/mock-upstream.mjs`** & **`tools/test-proxy-e2e.mjs`**: Spawns a mock upstream + real `token-meter.exe --proxy-only` binary and asserts all 4 protocols (streaming & non-streaming), error passthrough, header stripping, query preservation, key masking, `include_usage` injection, streaming TTFB < total, and SQLite rows directly via Node's built-in `node:sqlite`.
- **`tools/test-window-geometry.cjs`**: Pure-logic geometry regression test (22 assertions).
- **`tools/gen-icon.mjs`**: Generates the 1024×1024 source icon (requires Node ≥ 22.2 `zlib.crc32`).
