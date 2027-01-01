# TokenMeter — Third-Party Dependency Licenses

> **English** · [中文](#中文说明)

This application's build depends on open-source third-party libraries. The tables below list **direct dependencies** for TokenMeter v1.0.0 and their licenses (for quick review);
the complete license text of each dependency package is distributed with the package (`node_modules/` and the local Cargo cache),
and the installer artifacts comply with their license requirements.

> The complete, precise list (including all transitive dependencies) can be generated automatically with tools, for example:
> - Rust: `cargo install cargo-license && cargo license` (run under `src-tauri/`)
> - Frontend: `npx license-checker --production` or `pnpm licenses list`

## Frontend runtime dependencies

| Dependency | Version | License | Purpose |
|------|------|--------|------|
| @tauri-apps/api | 2.13.0 | MIT / Apache-2.0 | Tauri 2 frontend API (invoke/window/event) |
| react | 18.3.1 | MIT | UI framework |
| react-dom | 18.3.1 | MIT | React DOM rendering |
| zustand | 4.5.7 | MIT | State management |

## Frontend build/development dependencies

| Dependency | Version | License | Purpose |
|------|------|--------|------|
| vite | 4.5.14 | MIT | Build tool |
| typescript | 5.9.3 | Apache-2.0 | Type system |
| tailwindcss | 3.4.19 | MIT | Styling |
| postcss | 8.5.28 | MIT | CSS processing |
| autoprefixer | 10.5.5 | MIT | CSS vendor prefixes |
| @vitejs/plugin-react | 4.7.0 | MIT | React plugin |
| @tauri-apps/cli | 2.13.1 | MIT / Apache-2.0 | Tauri 2 packaging/icon commands |
| @types/react / @types/react-dom | 18.x | MIT | Type definitions |

## Rust backend direct dependencies

| Dependency | Version | License | Purpose |
|------|------|--------|------|
| tauri | 2.13.1 | MIT / Apache-2.0 | Desktop application framework (`tray-icon`, `image-png`) |
| tauri-build | 2.8.1 | MIT / Apache-2.0 | Build script |
| tauri-plugin-single-instance | 2.5.5 | MIT / Apache-2.0 | Single-instance guard plugin |
| tauri-plugin-autostart | 2.7.0 | MIT / Apache-2.0 | Launch-at-startup plugin |
| axum | 0.7.9 | MIT | Local HTTP reverse proxy server |
| reqwest | 0.12.28 | MIT / Apache-2.0 | Upstream HTTP & balance client (`stream`, `json`, `rustls-tls`) |
| futures-util | 0.3.34 | MIT / Apache-2.0 | Streaming body forwarding helpers |
| keyring | 3.6.3 | MIT / Apache-2.0 | Windows Credential Manager secret storage (`windows-native`) |
| serde / serde_json | 1.0.229 / 1.0.151 | MIT / Apache-2.0 | Serialization/deserialization (also used by `tm-core`) |
| tokio | 1.53.1 | MIT | Async runtime |
| chrono | 0.4.45 | MIT / Apache-2.0 | Time handling |
| log | 0.4.34 | MIT / Apache-2.0 | Logging facade |
| env_logger | 0.10.2 | MIT / Apache-2.0 | Log output |
| rusqlite | 0.31.0 (bundled) | MIT | Local SQLite persistence |
| uuid | 1.26.0 | MIT / Apache-2.0 | Request/ID generation |

## Packaging-related

| Component | License | Notes |
|------|--------|------|
| NSIS (packaging tool, downloaded at build time) | zlib License | Generates the Windows installer |
| WebView2 Runtime (target-machine runtime) | Microsoft proprietary (redistributable) | Used by the Tauri application on Windows |
| SQLite (bundled source) | Public Domain | Compiled into the artifact by `rusqlite`'s `bundled` feature |

## Notes

- The project icon is generated originally by `tools/gen-icon.mjs` (MIT, see `LICENSE`) and does not involve any third-party assets.
- If you distribute this application as a binary, please also include this file together with the complete license texts of the affected dependencies.

---

# 中文说明

本应用构建依赖开源第三方库。下表列出 TokenMeter v1.0.0 的**直接依赖**及其许可证（便于快速核查）；
每个依赖包的完整许可证文本随包分发（`node_modules/` 与 Cargo 本地缓存中可找到），
随安装包产物一并遵循其许可要求。

> 完整精确清单（含全部传递依赖）可用工具自动生成，例如：
> - Rust：`cargo install cargo-license && cargo license`（在 `src-tauri/` 下执行）
> - 前端：`npx license-checker --production` 或 `pnpm licenses list`

## 前端运行时依赖

| 依赖 | 版本 | 许可证 | 用途 |
|------|------|--------|------|
| @tauri-apps/api | 2.13.0 | MIT / Apache-2.0 | Tauri 2 前端 API（invoke/window/event） |
| react | 18.3.1 | MIT | UI 框架 |
| react-dom | 18.3.1 | MIT | React DOM 渲染 |
| zustand | 4.5.7 | MIT | 状态管理 |

## 前端构建/开发依赖

| 依赖 | 版本 | 许可证 | 用途 |
|------|------|--------|------|
| vite | 4.5.14 | MIT | 构建工具 |
| typescript | 5.9.3 | Apache-2.0 | 类型系统 |
| tailwindcss | 3.4.19 | MIT | 样式 |
| postcss | 8.5.28 | MIT | CSS 处理 |
| autoprefixer | 10.5.5 | MIT | CSS 兼容前缀 |
| @vitejs/plugin-react | 4.7.0 | MIT | React 插件 |
| @tauri-apps/cli | 2.13.1 | MIT / Apache-2.0 | Tauri 2 打包/图标命令 |
| @types/react / @types/react-dom | 18.x | MIT | 类型定义 |

## Rust 后端直接依赖

| 依赖 | 版本 | 许可证 | 用途 |
|------|------|--------|------|
| tauri | 2.13.1 | MIT / Apache-2.0 | 桌面应用框架（`tray-icon`、`image-png`） |
| tauri-build | 2.8.1 | MIT / Apache-2.0 | 构建脚本 |
| tauri-plugin-single-instance | 2.5.5 | MIT / Apache-2.0 | 单实例守卫插件 |
| tauri-plugin-autostart | 2.7.0 | MIT / Apache-2.0 | 开机自启动插件 |
| axum | 0.7.9 | MIT | 本地 HTTP 反向代理服务 |
| reqwest | 0.12.28 | MIT / Apache-2.0 | 上游 HTTP 与余额客户端（`stream`、`json`、`rustls-tls`） |
| futures-util | 0.3.34 | MIT / Apache-2.0 | 流式响应转发工具 |
| keyring | 3.6.3 | MIT / Apache-2.0 | Windows 凭据管理器存储（`windows-native`） |
| serde / serde_json | 1.0.229 / 1.0.151 | MIT / Apache-2.0 | 序列化/反序列化（`tm-core` 共用） |
| tokio | 1.53.1 | MIT | 异步运行时 |
| chrono | 0.4.45 | MIT / Apache-2.0 | 时间处理 |
| log | 0.4.34 | MIT / Apache-2.0 | 日志门面 |
| env_logger | 0.10.2 | MIT / Apache-2.0 | 日志输出 |
| rusqlite | 0.31.0（bundled） | MIT | 本地 SQLite 持久化 |
| uuid | 1.26.0 | MIT / Apache-2.0 | 请求/标识生成 |

## 打包相关

| 组件 | 许可证 | 说明 |
|------|--------|------|
| NSIS（打包工具，构建期下载） | zlib License | 生成 Windows 安装器 |
| WebView2 Runtime（目标机运行时） | Microsoft 专有（可再发行） | Tauri 应用在 Windows 上的运行时 |
| SQLite（bundled 源码） | Public Domain | 由 `rusqlite` 的 `bundled` 特性编译进产物 |

## 备注

- 本项目图标由 `tools/gen-icon.mjs` 原创生成（MIT，见 `LICENSE`），不涉及第三方素材。
- 若以二进制分发本应用，请同时附上本文件与受影响依赖的完整许可证文本。
