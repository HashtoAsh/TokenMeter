# TokenMeter 工具接入指南

> **最后核实日期：** 2027-01-01  
> **英文版：** [integrations.md](./integrations.md)

TokenMeter 在本机 `127.0.0.1` 启动轻量级本地代理（默认端口 `17321`，可在设置中修改），位于你的 AI 工具与上游模型厂商之间，用于实时精确统计 Token 用量、缓存命中、推理 Token、延迟与费用——**代理本身不保存你的 API Key**。

---

## 代理 URL 规则

将任意受支持工具的自定义 Base URL 指向：

```text
http://127.0.0.1:17321/{tool}/{provider}
```

转发规则：

```text
http://127.0.0.1:17321/{tool}/{provider}/<rest>?<query>
  ──► {provider.baseUrl}/<rest>?<query>
```

- **`{tool}`**：你在 TokenMeter 中用来区分来源工具的短标识（例如 `cline`、`roo`、`kilo`、`continue`、`cherrystudio`、`chatbox`、`lobechat`、`opencode`、`aider`、`zed`、`zcode`、`dsh`、`deepcode`、`dify`、`n8n`、`script`）。
- **`{provider}`**：TokenMeter 中配置的厂商 ID（对应内置预设 `providers.json`，如 `deepseek`、`kimi`、`zhipu-glm`、`zhipu-glm-anthropic`、`dashscope`、`siliconflow`、`volcengine-ark`、`minimax`、`xiaomi-mimo`、`openai`、`anthropic`、`gemini`、`openrouter`、`xai`、`mistral`、`groq`）。
- **API Key**：仍在各工具内填写你自己的真实 Key。TokenMeter 会原样透传 `Authorization` / `x-api-key` 请求头，仅记录打码指纹（`key_mask`）。
- **`/v1` 后缀注意事项**：
  - **OpenAI 兼容工具**：**不要**手动加 `/chat/completions`，客户端会自动拼接。大多数预设的 `baseUrl` 已包含 `/v1`（或 `/api/paas/v4`、`/api/v3` 等）；`deepseek` 预设为 `https://api.deepseek.com`（官方标准地址，带或不带 `/v1` 均可兼容）。
  - **Anthropic 兼容工具**：**不要**加 `/v1`。Anthropic SDK 会自动拼接 `/v1/messages`，如果再加 `/v1` 会变成 `/v1/v1/messages`（404）。

### 常用示例

| 工具 | 厂商预设 | 填入工具的 Base URL | 实际转发上游 |
| :--- | :--- | :--- | :--- |
| Cline | `deepseek` | `http://127.0.0.1:17321/cline/deepseek` | `https://api.deepseek.com` |
| Roo Code | `openrouter` | `http://127.0.0.1:17321/roo/openrouter` | `https://openrouter.ai/api/v1` |
| Continue | `zhipu-glm` | `http://127.0.0.1:17321/continue/zhipu-glm` | `https://open.bigmodel.cn/api/paas/v4` |
| Cherry Studio | `siliconflow` | `http://127.0.0.1:17321/cherrystudio/siliconflow` | `https://api.siliconflow.cn/v1` |
| OpenCode | `kimi` | `http://127.0.0.1:17321/opencode/kimi` | `https://api.moonshot.cn/v1` |
| Aider | `openai` | `http://127.0.0.1:17321/aider/openai` | `https://api.openai.com/v1` |
| 自定义 Anthropic SDK | `anthropic` | `http://127.0.0.1:17321/script/anthropic` | `https://api.anthropic.com` |
| 自定义 Anthropic SDK | `zhipu-glm-anthropic` | `http://127.0.0.1:17321/script/zhipu-glm-anthropic` | `https://open.bigmodel.cn/api/anthropic` |

---

## 兼容性总览

| 工具 | 状态 | 协议 | 支持本机 `127.0.0.1` | 配置位置 |
| :--- | :--- | :--- | :--- | :--- |
| **Cline** | 支持 | `openai_chat` | 是 | VS Code 扩展设置界面 |
| **Roo Code** | 支持 | `openai_chat` | 是 | VS Code 扩展设置界面 |
| **Kilo Code** | 支持 | `openai_chat` | 是 | VS Code → Kilo Code Providers → Custom provider |
| **Continue** | 支持 | `openai_chat` / `anthropic_messages` | 是 | `~/.continue/config.yaml` |
| **Cherry Studio** | 支持 | `openai_chat` | 是 | 设置 → 模型服务 → 添加提供商 |
| **Chatbox** | 支持 | `openai_chat` | 是 | 设置 → 模型配置 / AI 提供商 |
| **LobeChat** | 支持（桌面/本机） | `openai_chat` | 是（Docker 需注意网络） | 设置 → 语言模型 / AI 服务商 |
| **OpenCode** | 支持 | `openai_chat` | 是 | `opencode.json` / `opencode.jsonc` |
| **Aider** | 支持 | `openai_chat` | 是 | 环境变量 / CLI 参数 / `.aider.conf.yml` |
| **Zed** | 支持 | `openai_chat` | 是 | `settings.json`（`language_models.openai_compatible`） |
| **ZCode** | 支持 | `openai_chat` | 是 | 模型设置界面或 `~/.zcode/v2/config.json` |
| **DeepSeek Harness (`dsh`)** | 支持 | `openai_chat` | 是 | Web UI → Settings → Models → Custom Provider |
| **Deep Code CLI** | 支持 | `openai_chat` | 是 | `~/.deepcode/settings.json` |
| **Dify（自部署）** | 支持（仅自部署） | `openai_chat` | Docker 需注意网络 | 模型供应商 → OpenAI-API-compatible 插件 |
| **n8n（自部署）** | 支持（仅自部署） | `openai_chat` | 裸机是；Docker 需注意网络 | Credentials → OpenAI → Base URL |
| **自写脚本（SDK）** | 支持 | `openai_chat`、`openai_responses`、`anthropic_messages`、`gemini` | 是 | SDK 初始化参数 / 环境变量 |
| **Cursor** | **不支持** | — | **否**（云端转发） | 自定义 Base URL 经 `api2.cursor.sh` 云端转发 |
| **Windsurf** | **不支持** | — | **否**（云端转发） | 无任意自定义 Base URL，BYOK 经厂商云端转发 |

---

## 受支持工具配置步骤

### 1. Cline（VS Code 扩展）
- **状态：** 支持（`openai_chat`）
- **设置位置：** VS Code → Cline 面板 → 齿轮图标（Settings）
- **步骤：**
  1. 将 **API Provider** 选为 **OpenAI Compatible**（不要选普通的 `OpenAI`，后者锁定了官方地址）。
  2. **Base URL：** `http://127.0.0.1:17321/cline/deepseek`（将 `deepseek` 替换为你配置的厂商 ID）。
  3. **API Key：** 填写你的真实上游 API Key。
  4. **Model ID：** 填写准确的上游模型 ID（如 `deepseek-flash`）。
  5. 可选：展开 Model Configuration 手动填写上下文窗口与最大输出 Token。

### 2. Roo Code（VS Code 扩展）
- **状态：** 支持（`openai_chat`）
- **设置位置：** VS Code → Roo Code 面板 → 齿轮图标（Settings）
- **步骤：**
  1. 将 **API Provider** 选为 **OpenAI Compatible**。
  2. **Base URL：** `http://127.0.0.1:17321/roo/openrouter`。
  3. **API Key：** 填写你的真实上游 API Key。
  4. **Model ID：** 填写准确的上游模型 ID。
  5. 注意：Roo Code 仅使用原生 OpenAI `tool_calls`，请确保所选模型支持函数/工具调用。

### 3. Kilo Code（VS Code 扩展）
- **状态：** 支持（`openai_chat`）
- **设置位置：** VS Code → Kilo Code Providers 标签页 → 滚动到底部 → **Custom provider**
- **步骤：**
  1. **Provider ID：** 如 `tokenmeter-deepseek`。
  2. **Display name：** 如 `DeepSeek (TokenMeter)`。
  3. **Provider API：** **OpenAI Compatible**。
  4. **Base URL：** `http://127.0.0.1:17321/kilo/deepseek`。
  5. **API Key：** 填写你的真实上游 API Key。
  6. 从自动拉取的 `/models` 列表选择或手动输入模型 ID。

### 4. Continue
- **状态：** 支持（`openai_chat` / `anthropic_messages`）
- **设置位置：** `~/.continue/config.yaml`
- **示例（OpenAI 兼容）：**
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
- 注意：Continue 官方文档中原生 `provider: anthropic` 默认直连官方接口；接入自定义代理网关建议使用 `provider: openai` + `apiBase`。

### 5. Cherry Studio
- **状态：** 支持（`openai_chat`）
- **设置位置：** 设置（齿轮图标）→ **模型服务（Model Provider）** → **+ 添加提供商**
- **步骤：**
  1. **提供商类型 / 协议：** OpenAI / OpenAI Compatible。
  2. **API Key：** 填写你的真实上游 API Key。
  3. **API 地址（Base URL）：** `http://127.0.0.1:17321/cherrystudio/siliconflow`。
  4. 观察输入框下方的实时预览路径，确保解析为 `.../chat/completions` 且没有重复 `/v1/v1`。
  5. 点击 **管理** / **获取模型列表** 或手动添加模型 ID 并启用。

### 6. Chatbox
- **状态：** 支持（`openai_chat`）
- **设置位置：** 设置（齿轮图标）→ **模型配置 / AI 提供商** → **+ 添加自定义提供商**
- **步骤：**
  1. **API 模式 / 类型：** OpenAI API Compatible。
  2. **API 域名（API Host）：** `http://127.0.0.1:17321/chatbox/kimi`。
  3. **API 路径（API Path）：** 保持默认（通常为 `/chat/completions` 或 `/v1/chat/completions`，确认不重复 `/v1`）。
  4. **API Key：** 填写你的真实上游 API Key。
  5. 添加模型 ID 并保存。

### 7. LobeChat
- **状态：** 支持（`openai_chat`）—— 桌面端 / 本机部署
- **设置位置（界面）：** 设置（齿轮图标）→ **语言模型 / AI 服务商** → **OpenAI**（或自定义提供商）
- **步骤（界面）：**
  1. **API Key：** 填写你的真实上游 API Key。
  2. **API 代理地址（API Proxy URL）：** `http://127.0.0.1:17321/lobechat/openai`。
  3. 添加模型 ID 并保存。
- **自部署 Docker 环境变量：**
  ```env
  OPENAI_API_KEY=your-real-api-key
  OPENAI_PROXY_URL=http://host.docker.internal:17321/lobechat/openai
  OPENAI_MODEL_LIST=-all,+your-model-id
  ```
  > **Docker 注意：** 容器内的 `127.0.0.1` 指向容器自身。同时由于 TokenMeter 仅监听宿主机 `127.0.0.1`，默认 Docker bridge 网络无法直接访问它，需在 Linux 上使用 host 网络模式或本机端口转发。

### 8. OpenCode
- **状态：** 支持（`openai_chat`）
- **设置位置：** `opencode.json`（或 `opencode.jsonc`）
- **示例：**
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
- 注意：不同 OpenCode 版本中 `"settings"` 可能写作 `"options"`，`"package"` 可能写作 `"npm"`（如 `@ai-sdk/openai-compatible`）。不要在 `baseURL` 末尾加 `/chat/completions`。

### 9. Aider
- **状态：** 支持（`openai_chat`）
- **设置位置：** 环境变量、CLI 参数、`.env` 或 `~/.aider.conf.yml` / `.aider.conf.yml`
- **示例（CLI / 环境变量）：**
  ```bash
  export OPENAI_API_BASE=http://127.0.0.1:17321/aider/deepseek
  export OPENAI_API_KEY=your-real-deepseek-key
  aider --model openai/deepseek-flash
  ```
- **示例（`.aider.conf.yml`）：**
  ```yaml
  openai-api-base: http://127.0.0.1:17321/aider/deepseek
  openai-api-key: your-real-deepseek-key
  ```
- 注意：模型名前需加 `openai/` 前缀，使 Aider 使用 OpenAI 兼容驱动。

### 10. Zed
- **状态：** 支持（`openai_chat`）
- **设置位置：** `settings.json`（`language_models.openai_compatible`），Key 通过界面系统钥匙串或环境变量提供
- **示例 `settings.json`：**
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
- **API Key：** **不要**将 Key 写进 `settings.json`。通过 `agent: open settings` → **LLM Providers** 填入，或设置环境变量 `TM_DEEPSEEK_API_KEY`（规则：将 provider ID 转为大写下划线并加 `_API_KEY`）。

### 11. ZCode
- **状态：** 支持（`openai_chat`）
- **设置位置：** 聊天框底部模型选择器 → **管理模型（Manage models）**（或 **设置 → 模型设置**）→ **添加提供商（Add Provider）**（配置文件：`~/.zcode/v2/config.json`）
- **步骤：**
  1. **API 格式 / 协议：** Chat Completions（`/chat/completions`）。
  2. **Base URL：** `http://127.0.0.1:17321/zcode/zhipu-glm`（不要加 `/chat/completions`）。
  3. **API Key：** 填写你的真实上游 API Key。
  4. 添加准确的 Model ID，启用并保存。
- 注意：若手动编辑 `~/.zcode/v2/config.json`，请先彻底关闭 ZCode，否则退出时会用内存中的配置覆盖磁盘文件。

### 12. DeepSeek 相关 Harness / CLI

#### DeepSeek Harness（`dsh`）
- **状态：** 支持（`openai_chat`）
- **设置位置：** 本地 Web UI → **Settings → Models → Custom Provider**
- **步骤：** 新建自定义提供商，填写 **Base URL** 为 `http://127.0.0.1:17321/dsh/deepseek`，以及你的 DeepSeek API Key。

#### Deep Code CLI（`@vegamo/deepcode-cli`）
- **状态：** 支持（`openai_chat`）
- **设置位置：** `~/.deepcode/settings.json`
- **示例：**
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

### 13. 自部署 Dify
- **状态：** 支持（`openai_chat`）—— 仅限本机/自部署实例（Dify 云端无法访问你的本机回环地址）
- **设置位置：** 设置 → **模型供应商** → **OpenAI-API-compatible** 插件
- **配置：**
  - **API Base URL：** `http://127.0.0.1:17321/dify/openai`（裸机）或 `http://host.docker.internal:17321/dify/openai`（Docker）。
  - **API Key：** 填写你的真实上游 API Key。
  - **Model Name：** 填写准确的上游模型 ID。
- **Docker 注意：** 需在 `.env` 开启 `SANDBOX_ENABLE_NETWORK=true`，Linux 环境需在 `docker-compose.yml` 添加 `extra_hosts: ["host.docker.internal:host-gateway"]`。此外，由于 TokenMeter 严格监听宿主机 `127.0.0.1`，容器访问宿主机回环地址需配合 host 网络或本机转发器。

### 14. 自部署 n8n
- **状态：** 支持（`openai_chat`）—— 裸机或自部署实例
- **设置位置：** Credentials → **OpenAI** → **Base URL**
- **配置：**
  - **Base URL（裸机）：** `http://127.0.0.1:17321/n8n/openai`
  - **Base URL（Docker）：** `http://host.docker.internal:17321/n8n/openai`（Linux 需添加 `extra_hosts: ["host.docker.internal:host-gateway"]`；同样注意 TokenMeter 仅绑定宿主机 `127.0.0.1`）。
  - **API Key：** 填写你的真实上游 API Key。

### 15. 自写脚本（OpenAI SDK / Anthropic SDK）

#### OpenAI Python SDK（`openai_chat`）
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
*（启用 **Inject stream usage** 后，TokenMeter 会自动为 `openai_chat` 流式请求补齐 `stream_options.include_usage = true`。）*

#### OpenAI JavaScript / TypeScript SDK（`openai_chat`）
```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://127.0.0.1:17321/script/openai",
  apiKey: process.env.OPENAI_API_KEY,
});
```

#### Anthropic Python SDK（`anthropic_messages`）
```python
import anthropic

client = anthropic.Anthropic(
    base_url="http://127.0.0.1:17321/script/anthropic",  # 不要加 /v1
    api_key="your-real-anthropic-key",
)

msg = client.messages.create(
    model="claude-sonnet-5-6",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hello!"}],
)
```
对 `zhipu-glm-anthropic`（`http://127.0.0.1:17321/script/zhipu-glm-anthropic`）及其他在 TokenMeter 中添加的 Anthropic 兼容厂商同样适用。

---

## 不支持的工具

### Cursor —— 不支持
虽然 Cursor 在 Settings → Models 中提供了 **Override OpenAI Base URL** 开关，但**其自定义 Base URL 请求会经由 Cursor 云端服务器（`api2.cursor.sh`）转发**。填写 `http://127.0.0.1:17321/...` 时，云端服务器只会尝试连接它自己的回环地址而无法访问你的电脑。出于本地隐私与安全考虑，TokenMeter 仅监听 `127.0.0.1`，因此 **Cursor 不在支持范围内**。

### Windsurf —— 不支持
Windsurf **不提供**任意自定义 OpenAI/Anthropic Base URL 配置，且其 BYOK 请求经厂商云端代理转发，无法访问本机 `127.0.0.1`，因此 **Windsurf 不在支持范围内**。

---

## 常见问题

- **报错 404 且路径出现 `/v1/v1/...`**：工具在已经包含 `/v1` 的预设地址后又拼了一次 `/v1`，或在 Anthropic 兼容地址末尾误加了 `/v1`。请去掉重复的 `/v1`。
- **流式请求统计为 0 token**：请确认 TokenMeter 对应厂商开启了 **Inject stream usage**（`openai_chat` 默认开启）。部分上游在流被中断时仍可能不返回 `usage`。
- **费用显示为空 / 未定价**：请查看 `pricing.json` 或在 TokenMeter **设置** 中添加自定义价格。对于未核实、动态定价或仅限商务询价的模型，TokenMeter 坚持留空（`null`），绝不编造价格。
- **不同币种不会相加**：TokenMeter 将 `CNY` 与 `USD` 严格分开展示，不会跨币种求和。
- **Docker 容器无法访问 `127.0.0.1:17321`**：TokenMeter 仅监听宿主机回环网卡（`127.0.0.1`）。建议在宿主机直接运行工具，或在了解安全影响的前提下使用宿主机侧的端口转发/网络配置。
