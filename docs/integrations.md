# TokenMeter Tool Integration Guide

> **Last verified:** 2027-01-01  
> **Companion guide:** [中文版 (integrations.ZH.md)](./integrations.ZH.md)

TokenMeter runs a lightweight local proxy strictly on `127.0.0.1` (default port `17321`, configurable in Settings). It sits between your AI tools and upstream model providers to record exact token usage, cache hits, reasoning tokens, latency, and cost — **without storing your tool API keys**.

---

## Proxy URL Pattern

Point any supported tool's custom base URL to:

```text
http://127.0.0.1:17321/{tool}/{provider}
```

How routing works:

```text
http://127.0.0.1:17321/{tool}/{provider}/<rest>?<query>
  ──► {provider.baseUrl}/<rest>?<query>
```

- **`{tool}`**: Any short lowercase label you want to group requests by in TokenMeter (e.g., `cline`, `roo`, `kilo`, `continue`, `cherrystudio`, `chatbox`, `lobechat`, `opencode`, `aider`, `zed`, `zcode`, `dsh`, `deepcode`, `dify`, `n8n`, `script`).
- **`{provider}`**: The provider ID configured in TokenMeter (matches built-in presets in `providers.json`, such as `deepseek`, `kimi`, `zhipu-glm`, `zhipu-glm-anthropic`, `dashscope`, `siliconflow`, `volcengine-ark`, `minimax`, `xiaomi-mimo`, `openai`, `anthropic`, `gemini`, `openrouter`, `xai`, `mistral`, `groq`).
- **API keys**: Keep your real provider API key in the tool itself. TokenMeter forwards `Authorization` / `x-api-key` headers directly upstream and only logs a masked fingerprint (`key_mask`).
- **`/v1` suffix rule**:
  - **OpenAI-compatible tools**: Do **not** append `/chat/completions`; the client appends it automatically. Most presets already include `/v1` (or `/api/paas/v4`, `/api/v3`, etc.), except `deepseek` (`https://api.deepseek.com`), which accepts both with and without `/v1`.
  - **Anthropic-compatible tools**: Do **not** append `/v1`. Anthropic SDKs automatically append `/v1/messages`, so appending `/v1` results in `/v1/v1/messages` (404).

### Quick Example URLs

| Tool | Provider Preset | Base URL to Paste into Tool | Upstream Target |
| :--- | :--- | :--- | :--- |
| Cline | `deepseek` | `http://127.0.0.1:17321/cline/deepseek` | `https://api.deepseek.com` |
| Roo Code | `openrouter` | `http://127.0.0.1:17321/roo/openrouter` | `https://openrouter.ai/api/v1` |
| Continue | `zhipu-glm` | `http://127.0.0.1:17321/continue/zhipu-glm` | `https://open.bigmodel.cn/api/paas/v4` |
| Cherry Studio | `siliconflow` | `http://127.0.0.1:17321/cherrystudio/siliconflow` | `https://api.siliconflow.cn/v1` |
| OpenCode | `kimi` | `http://127.0.0.1:17321/opencode/kimi` | `https://api.moonshot.cn/v1` |
| Aider | `openai` | `http://127.0.0.1:17321/aider/openai` | `https://api.openai.com/v1` |
| Custom Anthropic SDK | `anthropic` | `http://127.0.0.1:17321/script/anthropic` | `https://api.anthropic.com` |
| Custom Anthropic SDK | `zhipu-glm-anthropic` | `http://127.0.0.1:17321/script/zhipu-glm-anthropic` | `https://open.bigmodel.cn/api/anthropic` |

---

## Compatibility Summary

| Tool | Status | Protocol | Localhost (`127.0.0.1`) | Config Location |
| :--- | :--- | :--- | :--- | :--- |
| **Cline** | Supported | `openai_chat` | Yes | VS Code Extension Settings UI |
| **Roo Code** | Supported | `openai_chat` | Yes | VS Code Extension Settings UI |
| **Kilo Code** | Supported | `openai_chat` | Yes | VS Code → Kilo Code Providers → Custom provider |
| **Continue** | Supported | `openai_chat` / `anthropic_messages` | Yes | `~/.continue/config.yaml` |
| **Cherry Studio** | Supported | `openai_chat` | Yes | Settings → Model Provider → Add Provider |
| **Chatbox** | Supported | `openai_chat` | Yes | Settings → Model Configuration / AI Provider |
| **LobeChat** | Supported (desktop/local) | `openai_chat` | Yes (Docker needs host routing) | Settings → Language Model / AI Service Provider |
| **OpenCode** | Supported | `openai_chat` | Yes | `opencode.json` / `opencode.jsonc` |
| **Aider** | Supported | `openai_chat` | Yes | Env var / CLI flag / `.aider.conf.yml` |
| **Zed** | Supported | `openai_chat` | Yes | `settings.json` (`language_models.openai_compatible`) |
| **ZCode** | Supported | `openai_chat` | Yes | Model Settings UI or `~/.zcode/v2/config.json` |
| **DeepSeek Harness (`dsh`)** | Supported | `openai_chat` | Yes | Web UI → Settings → Models → Custom Provider |
| **Deep Code CLI** | Supported | `openai_chat` | Yes | `~/.deepcode/settings.json` |
| **Dify (self-hosted)** | Supported (local/self-hosted) | `openai_chat` | Docker caveats apply | Model Provider → OpenAI-API-compatible plugin |
| **n8n (self-hosted)** | Supported (local/self-hosted) | `openai_chat` | Bare-metal Yes; Docker caveats apply | Credentials → OpenAI → Base URL |
| **Custom Scripts (SDKs)** | Supported | `openai_chat`, `openai_responses`, `anthropic_messages`, `gemini` | Yes | SDK constructor / env vars |
| **Cursor** | **NOT Supported** | — | **No** (cloud-routed) | Routes custom Base URL via `api2.cursor.sh` |
| **Windsurf** | **NOT Supported** | — | **No** (cloud-routed) | No arbitrary custom Base URL; vendor cloud proxy |

---

## Supported Tools

### 1. Cline (VS Code Extension)
- **Status:** Supported (`openai_chat`)
- **Settings location:** VS Code → Cline panel → Gear icon (Settings)
- **Steps:**
  1. Set **API Provider** to **OpenAI Compatible** (do not choose plain `OpenAI`, which locks the endpoint).
  2. **Base URL:** `http://127.0.0.1:17321/cline/deepseek` (replace `deepseek` with your configured provider ID).
  3. **API Key:** Your real upstream API key.
  4. **Model ID:** Exact upstream model ID (e.g., `deepseek-flash`).
  5. Optional: Expand Model Configuration to set Context Window and Max Output Tokens.

### 2. Roo Code (VS Code Extension)
- **Status:** Supported (`openai_chat`)
- **Settings location:** VS Code → Roo Code panel → Gear icon (Settings)
- **Steps:**
  1. Set **API Provider** to **OpenAI Compatible**.
  2. **Base URL:** `http://127.0.0.1:17321/roo/openrouter`.
  3. **API Key:** Your real upstream API key.
  4. **Model ID:** Exact upstream model ID.
  5. Note: Roo Code uses native OpenAI `tool_calls` exclusively; ensure your chosen upstream model supports tool calling.

### 3. Kilo Code (VS Code Extension)
- **Status:** Supported (`openai_chat`)
- **Settings location:** VS Code → Kilo Code Providers tab → scroll to bottom → **Custom provider**
- **Steps:**
  1. **Provider ID:** e.g. `tokenmeter-deepseek`.
  2. **Display name:** e.g. `DeepSeek (TokenMeter)`.
  3. **Provider API:** **OpenAI Compatible**.
  4. **Base URL:** `http://127.0.0.1:17321/kilo/deepseek`.
  5. **API Key:** Your real upstream API key.
  6. Pick models from auto-fetched `/models` (if supported by the upstream) or add the exact Model ID manually.

### 4. Continue
- **Status:** Supported (`openai_chat` / `anthropic_messages`)
- **Settings location:** `~/.continue/config.yaml`
- **Example (OpenAI-compatible):**
  ```yaml
  name: TokenMeter Config
  version: 0.0.1
  schema: v1

  models:
    - name: DeepSeek Flash (TokenMeter)
      provider: openai
      model: deepseek-flash
      apiBase: http://127.0.0.1:17321/continue/deepseek
      apiKey: ${{ secrets.DEEPSEEK_API_KEY }}
      roles:
        - chat
        - edit
        - apply
  ```
- Note: For native `provider: anthropic`, official Continue docs target Anthropic's native endpoint directly; use `provider: openai` with `apiBase` for arbitrary custom gateways unless your Continue version explicitly exposes `apiBase` for Anthropic.

### 5. Cherry Studio
- **Status:** Supported (`openai_chat`)
- **Settings location:** Settings (gear icon) → **Model Provider** → **+ Add Provider**
- **Steps:**
  1. **Provider Type / Protocol:** OpenAI / OpenAI Compatible.
  2. **API Key:** Your real upstream API key.
  3. **Base URL / API Host:** `http://127.0.0.1:17321/cherrystudio/siliconflow`.
  4. Check the live URL preview beneath the input field to verify it resolves to `.../chat/completions` without duplicating `/v1/v1`.
  5. Click **Manage** / **Get Model List** or add the Model ID manually and enable the provider.

### 6. Chatbox
- **Status:** Supported (`openai_chat`)
- **Settings location:** Settings (gear icon) → **Model Configuration / AI Provider** → **+ Add Custom Provider**
- **Steps:**
  1. **API Mode / Type:** OpenAI API Compatible.
  2. **API Host:** `http://127.0.0.1:17321/chatbox/kimi`.
  3. **API Path:** Leave default (typically `/chat/completions` or `/v1/chat/completions`; verify it does not duplicate `/v1`).
  4. **API Key:** Your real upstream API key.
  5. Add your exact Model ID and save.

### 7. LobeChat
- **Status:** Supported (`openai_chat`) — Desktop / local web instance
- **Settings location (UI):** Settings (gear icon) → **Language Model / AI Service Provider** → **OpenAI** (or Custom Provider)
- **Steps (UI):**
  1. **API Key:** Your real upstream API key.
  2. **API Proxy URL:** `http://127.0.0.1:17321/lobechat/openai`.
  3. Add the desired Model ID and save.
- **Self-hosted Docker env vars:**
  ```env
  OPENAI_API_KEY=your-real-api-key
  OPENAI_PROXY_URL=http://host.docker.internal:17321/lobechat/openai
  OPENAI_MODEL_LIST=-all,+your-model-id
  ```
  > **Docker note:** Inside a container, `127.0.0.1` points to the container itself. Also, because TokenMeter binds strictly to `127.0.0.1` on the host, Docker bridge networks cannot reach it unless you use host networking (Linux) or a local port forwarder/reverse proxy on the host.

### 8. OpenCode
- **Status:** Supported (`openai_chat`)
- **Settings location:** `opencode.json` (or `opencode.jsonc`)
- **Example:**
  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "providers": {
      "tm-deepseek": {
        "name": "DeepSeek (TokenMeter)",
        "package": "@opencode/ai/providers/openai-compatible",
        "env": ["DEEPSEEK_API_KEY"],
        "settings": {
          "baseURL": "http://127.0.0.1:17321/opencode/deepseek"
        },
        "models": {
          "deepseek-flash": {
            "name": "DeepSeek Flash"
          }
        }
      }
    }
  }
  ```
- Note: Depending on your OpenCode version, `"settings"` may be named `"options"` and `"package"` may be named `"npm"` (with `@ai-sdk/openai-compatible`). Do not append `/chat/completions` to `baseURL`.

### 9. Aider
- **Status:** Supported (`openai_chat`)
- **Settings location:** Environment variables, CLI flags, `.env`, or `~/.aider.conf.yml` / `.aider.conf.yml`
- **Example (CLI / environment):**
  ```bash
  export OPENAI_API_BASE=http://127.0.0.1:17321/aider/deepseek
  export OPENAI_API_KEY=your-real-deepseek-key
  aider --model openai/deepseek-flash
  ```
- **Example (`.aider.conf.yml`):**
  ```yaml
  openai-api-base: http://127.0.0.1:17321/aider/deepseek
  openai-api-key: your-real-deepseek-key
  ```
- Note: Prefix the model ID with `openai/` so Aider uses the OpenAI-compatible client driver.

### 10. Zed
- **Status:** Supported (`openai_chat`)
- **Settings location:** `settings.json` (`language_models.openai_compatible`) + UI keychain or env var for the key
- **Example `settings.json`:**
  ```json
  {
    "language_models": {
      "openai_compatible": {
        "tm_deepseek": {
          "api_url": "http://127.0.0.1:17321/zed/deepseek",
          "available_models": [
            {
              "name": "deepseek-flash",
              "display_name": "DeepSeek Flash (TokenMeter)",
              "max_tokens": 64000,
              "capabilities": {
                "tools": true,
                "images": false
              }
            }
          ]
        }
      }
    }
  }
  ```
- **API Key:** Do **not** place API keys in `settings.json`. Enter it in Zed via `agent: open settings` → **LLM Providers**, or export `TM_DEEPSEEK_API_KEY` (derived from your provider key name in UPPER_SNAKE_CASE + `_API_KEY`).

### 11. ZCode
- **Status:** Supported (`openai_chat`)
- **Settings location:** Model selector at bottom of chat → **Manage models** (or **Settings → Model Settings**) → **Add Provider** (file: `~/.zcode/v2/config.json`)
- **Steps:**
  1. **API Format / Protocol:** Chat Completions (`/chat/completions`).
  2. **Base URL:** `http://127.0.0.1:17321/zcode/zhipu-glm` (do not append `/chat/completions`).
  3. **API Key:** Your real upstream API key.
  4. Add exact Model IDs, enable the provider/models, and save.
- Note: If editing `~/.zcode/v2/config.json` manually, close ZCode completely first because it caches the registry in memory and overwrites the file on exit.

### 12. DeepSeek-Related Harnesses

#### DeepSeek Harness (`dsh`)
- **Status:** Supported (`openai_chat`)
- **Settings location:** Local Web UI → **Settings → Models → Custom Provider**
- **Steps:** Add a custom provider entry with your provider ID, **Base URL** `http://127.0.0.1:17321/dsh/deepseek`, and your DeepSeek API key.

#### Deep Code CLI (`@vegamo/deepcode-cli`)
- **Status:** Supported (`openai_chat`)
- **Settings location:** `~/.deepcode/settings.json`
- **Example:**
  ```json
  {
    "env": {
      "MODEL": "deepseek-v4-pro",
      "BASE_URL": "http://127.0.0.1:17321/deepcode/deepseek",
      "API_KEY": "your-real-deepseek-key"
    },
    "thinkingEnabled": true,
    "reasoningEffort": "max"
  }
  ```

### 13. Self-Hosted Dify
- **Status:** Supported (`openai_chat`) — Self-hosted instances only (Dify Cloud cannot reach your local machine)
- **Settings location:** Settings → **Model Provider** → **OpenAI-API-compatible** plugin
- **Configuration:**
  - **API Base URL:** `http://127.0.0.1:17321/dify/openai` (bare-metal) or `http://host.docker.internal:17321/dify/openai` (Docker).
  - **API Key:** Your real upstream API key.
  - **Model Name:** Exact upstream model ID.
- **Docker caveats:** Ensure `SANDBOX_ENABLE_NETWORK=true` in `.env` and add `extra_hosts: ["host.docker.internal:host-gateway"]` on Linux. Because TokenMeter listens strictly on `127.0.0.1` on the host, Docker bridge containers need host networking or a local host-side forwarder to reach port `17321`.

### 14. Self-Hosted n8n
- **Status:** Supported (`openai_chat`) — Bare-metal or self-hosted instances
- **Settings location:** Credentials → **OpenAI** → **Base URL**
- **Configuration:**
  - **Base URL (bare-metal):** `http://127.0.0.1:17321/n8n/openai`
  - **Base URL (Docker):** `http://host.docker.internal:17321/n8n/openai` (on Linux add `extra_hosts: ["host.docker.internal:host-gateway"]`; see Docker loopback note above since TokenMeter binds strictly to `127.0.0.1`).
  - **API Key:** Your real upstream API key.

### 15. Custom Scripts (OpenAI SDK / Anthropic SDK)

#### OpenAI Python SDK (`openai_chat`)
```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:17321/script/deepseek",
    api_key="your-real-deepseek-key",
)

resp = client.chat.completions.create(
    model="deepseek-flash",
    messages=[{"role": "user", "content": "Hello!"}],
    stream=True,
)
for chunk in resp:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="")
```
*(TokenMeter automatically injects `stream_options.include_usage = true` for `openai_chat` streaming requests when enabled.)*

#### OpenAI JavaScript / TypeScript SDK (`openai_chat`)
```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://127.0.0.1:17321/script/openai",
  apiKey: process.env.OPENAI_API_KEY,
});
```

#### Anthropic Python SDK (`anthropic_messages`)
```python
import anthropic

client = anthropic.Anthropic(
    base_url="http://127.0.0.1:17321/script/anthropic",  # NO /v1 suffix
    api_key="your-real-anthropic-key",
)

msg = client.messages.create(
    model="claude-sonnet-5-6",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hello!"}],
)
```
Works identically with `zhipu-glm-anthropic` (`http://127.0.0.1:17321/script/zhipu-glm-anthropic`), or any custom Anthropic-compatible provider you add in TokenMeter.

---

## NOT Supported Tools

### Cursor — NOT Supported
Even though Cursor has an **Override OpenAI Base URL** toggle in Settings → Models, **Cursor routes custom base URL requests through its own cloud backend (`api2.cursor.sh`)**. When you enter `http://127.0.0.1:17321/...`, Cursor's cloud server tries to connect to its own loopback interface and fails. TokenMeter deliberately binds only to `127.0.0.1` for local privacy and security, so Cursor is **not supported**.

### Windsurf — NOT Supported
Windsurf does **not** expose an arbitrary custom OpenAI/Anthropic base URL setting, and its BYOK requests route through vendor-managed cloud servers that cannot reach `127.0.0.1` on your local machine. Windsurf is **not supported**.

---

## Troubleshooting

- **404 with `/v1/v1/...`:** Your tool added `/v1` on top of a provider `baseUrl` that already ends in `/v1` (or you added `/v1` to an Anthropic-compatible URL). Remove the duplicate `/v1`.
- **Stream requests show 0 tokens:** Make sure **Inject stream usage** is enabled on the provider in TokenMeter (default `true` for `openai_chat`). Some upstream providers still omit usage on canceled streams.
- **Cost shows empty / unpriced:** Check `pricing.json` or add a custom price override in TokenMeter **Settings**. TokenMeter leaves unverified, dynamic, or Contact-Sales prices as `null` instead of guessing.
- **Different currencies not summed:** TokenMeter tracks `CNY` and `USD` separately and never adds them together.
- **Docker container cannot reach `127.0.0.1:17321`:** TokenMeter only listens on the host loopback interface (`127.0.0.1`). Run your tool on the host directly, or use a local host-side network bridge if you understand the security implications.
