import type { Protocol, ProviderConfig } from '../types';

export interface ToolIntegration {
  id: string;
  label: string;
  slug: string;
  location: string;
  protocols: Protocol[];
  snippetLabel: string;
  steps: string[];
  note?: string;
  buildSnippet: (ctx: SnippetContext) => string;
}

export interface SnippetContext {
  baseUrl: string;
  port: number;
  toolSlug: string;
  providerId: string;
  providerName: string;
  protocol: Protocol;
  sampleModel: string;
  envKeyName: string;
}

function guessSampleModel(providerId: string, protocol: Protocol): string {
  const id = providerId.toLowerCase();
  if (id.includes('deepseek')) return 'deepseek-flash';
  if (id.includes('kimi')) return 'kimi-k2';
  if (id.includes('zhipu') || id.includes('glm')) return 'glm-4.7';
  if (id.includes('dashscope')) return 'qwen-plus';
  if (id.includes('siliconflow')) return 'deepseek-ai/DeepSeek-V3';
  if (id.includes('volcengine')) return 'doubao-seed-1-6';
  if (id.includes('minimax')) return 'MiniMax-M1';
  if (id.includes('mimo')) return 'mimo-v2-flash';
  if (id.includes('anthropic') || protocol === 'anthropic_messages') return 'claude-sonnet-4-5';
  if (id.includes('gemini') || protocol === 'gemini') return 'gemini-2.5-flash';
  if (id.includes('openrouter')) return 'openai/gpt-4o-mini';
  if (id.includes('xai')) return 'grok-3-mini';
  if (id.includes('mistral')) return 'mistral-small-latest';
  if (id.includes('groq')) return 'llama-3.3-70b-versatile';
  return 'gpt-4o-mini';
}

function toEnvKeyName(providerId: string): string {
  const clean = providerId.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `${clean || 'PROVIDER'}_API_KEY`;
}

export function buildProxyBaseUrl(port: number, toolSlug: string, providerId: string): string {
  return `http://127.0.0.1:${port}/${toolSlug}/${providerId || 'deepseek'}`;
}

export function buildSnippetContext(
  port: number,
  tool: ToolIntegration,
  provider: ProviderConfig | null,
): SnippetContext {
  const providerId = provider?.id || 'deepseek';
  const providerName = provider?.name || 'DeepSeek';
  const protocol = provider?.protocol || 'openai_chat';
  return {
    baseUrl: buildProxyBaseUrl(port, tool.slug, providerId),
    port,
    toolSlug: tool.slug,
    providerId,
    providerName,
    protocol,
    sampleModel: guessSampleModel(providerId, protocol),
    envKeyName: toEnvKeyName(providerId),
  };
}

export const TOOL_INTEGRATIONS: ToolIntegration[] = [
  {
    id: 'cline',
    label: 'Cline',
    slug: 'cline',
    location: 'VS Code → Cline → Settings',
    protocols: ['openai_chat'],
    snippetLabel: 'Cline 填入参数',
    steps: [
      'API Provider 选择 OpenAI Compatible（勿选锁定官方地址的 OpenAI）。',
      '填入下方 Base URL 与你的真实上游 API Key。',
      '填写准确的上游 Model ID。',
    ],
    buildSnippet: (c) => `API Provider: OpenAI Compatible
Base URL:     ${c.baseUrl}
API Key:      <你的 ${c.providerName} API Key>
Model ID:     ${c.sampleModel}`,
  },
  {
    id: 'roo',
    label: 'Roo Code',
    slug: 'roo',
    location: 'VS Code → Roo Code → Settings',
    protocols: ['openai_chat'],
    snippetLabel: 'Roo Code 填入参数',
    steps: [
      'API Provider 选择 OpenAI Compatible。',
      '填入下方 Base URL、真实 API Key 与支持 tool_calls 的 Model ID。',
    ],
    note: 'Roo Code 依赖原生 OpenAI tool_calls，请确保所选模型支持函数调用。',
    buildSnippet: (c) => `API Provider: OpenAI Compatible
Base URL:     ${c.baseUrl}
API Key:      <你的 ${c.providerName} API Key>
Model ID:     ${c.sampleModel}`,
  },
  {
    id: 'kilo',
    label: 'Kilo Code',
    slug: 'kilo',
    location: 'VS Code → Kilo Code → Providers → Custom provider',
    protocols: ['openai_chat'],
    snippetLabel: 'Kilo Code 自定义提供商',
    steps: [
      '滚动至 Providers 页底部，点击 Custom provider。',
      'Provider API 选择 OpenAI Compatible，填入下方 Base URL。',
      '填入真实 Key 后拉取模型列表或手动填写 Model ID。',
    ],
    buildSnippet: (c) => `Provider ID:  tokenmeter-${c.providerId}
Display Name: ${c.providerName} (TokenMeter)
Provider API: OpenAI Compatible
Base URL:     ${c.baseUrl}
API Key:      <你的 ${c.providerName} API Key>`,
  },
  {
    id: 'continue',
    label: 'Continue',
    slug: 'continue',
    location: '~/.continue/config.yaml',
    protocols: ['openai_chat'],
    snippetLabel: 'config.yaml 片段',
    steps: [
      '打开 ~/.continue/config.yaml，在 models 下添加下列配置。',
      '在 Continue Secrets 或环境变量中提供真实 Key。',
    ],
    note: '接入自定义网关推荐使用 provider: openai 搭配 apiBase。',
    buildSnippet: (c) => `models:
  - name: ${c.providerName} (TokenMeter)
    provider: openai
    model: ${c.sampleModel}
    apiBase: ${c.baseUrl}
    apiKey: \${{ secrets.${c.envKeyName} }}
    roles: [chat, edit, apply]`,
  },
  {
    id: 'cherrystudio',
    label: 'Cherry Studio',
    slug: 'cherrystudio',
    location: '设置 → 模型服务 → + 添加提供商',
    protocols: ['openai_chat'],
    snippetLabel: 'Cherry Studio 参数',
    steps: [
      '协议选择 OpenAI / OpenAI Compatible。',
      '填入 Base URL 与真实 Key，核对输入框下方预览路径无重复 /v1/v1。',
      '获取模型列表或手动添加 Model ID 后启用。',
    ],
    buildSnippet: (c) => `提供商类型: OpenAI Compatible
API 地址:   ${c.baseUrl}
API Key:    <你的 ${c.providerName} API Key>
模型 ID:    ${c.sampleModel}`,
  },
  {
    id: 'chatbox',
    label: 'Chatbox',
    slug: 'chatbox',
    location: '设置 → 模型配置 / AI 提供商 → 添加自定义提供商',
    protocols: ['openai_chat'],
    snippetLabel: 'Chatbox 参数',
    steps: [
      'API 模式选择 OpenAI API Compatible。',
      '填入 API 域名（API Host），API 路径保持默认且确认无重复 /v1。',
    ],
    buildSnippet: (c) => `API 模式: OpenAI API Compatible
API 域名: ${c.baseUrl}
API Key:  <你的 ${c.providerName} API Key>
模型 ID:  ${c.sampleModel}`,
  },
  {
    id: 'lobechat',
    label: 'LobeChat',
    slug: 'lobechat',
    location: '设置 → 语言模型 / AI 服务商 → OpenAI',
    protocols: ['openai_chat'],
    snippetLabel: 'UI 参数 / Docker 环境变量',
    steps: [
      '桌面端/本机 Web 版：在 OpenAI 服务商中填写 API Proxy URL 与真实 Key。',
      'Docker 自部署需注意 TokenMeter 仅监听宿主机 127.0.0.1，需配合 host 网络或本机转发。',
    ],
    buildSnippet: (c) => `# 桌面端 / 本机界面填入 API Proxy URL:
${c.baseUrl}

# 自部署 Docker 参考环境变量:
OPENAI_API_KEY=<你的 ${c.providerName} API Key>
OPENAI_PROXY_URL=http://host.docker.internal:${c.port}/${c.toolSlug}/${c.providerId}
OPENAI_MODEL_LIST=-all,+${c.sampleModel}`,
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    slug: 'opencode',
    location: 'opencode.json / opencode.jsonc',
    protocols: ['openai_chat'],
    snippetLabel: 'opencode.json 片段',
    steps: [
      '在项目或全局 opencode.json 中添加以下自定义 provider。',
      '导出对应环境变量，不要在 baseURL 末尾追加 /chat/completions。',
    ],
    note: '不同版本中 "settings"/"package" 可能写作 "options"/"npm"。',
    buildSnippet: (c) => JSON.stringify(
      {
        providers: {
          [`tm-${c.providerId}`]: {
            name: `${c.providerName} (TokenMeter)`,
            package: '@opencode/ai/providers/openai-compatible',
            env: [c.envKeyName],
            settings: {
              baseURL: c.baseUrl,
            },
            models: {
              [c.sampleModel]: { name: c.sampleModel },
            },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'aider',
    label: 'Aider',
    slug: 'aider',
    location: '环境变量 / .aider.conf.yml',
    protocols: ['openai_chat'],
    snippetLabel: 'Shell / .aider.conf.yml',
    steps: [
      '设置 OPENAI_API_BASE 与真实 OPENAI_API_KEY。',
      '启动 Aider 时为模型名添加 openai/ 前缀。',
    ],
    buildSnippet: (c) => `# PowerShell:
$env:OPENAI_API_BASE="${c.baseUrl}"
$env:OPENAI_API_KEY="<你的 ${c.providerName} API Key>"
aider --model openai/${c.sampleModel}

# Bash:
export OPENAI_API_BASE="${c.baseUrl}"
export OPENAI_API_KEY="<你的 ${c.providerName} API Key>"
aider --model openai/${c.sampleModel}`,
  },
  {
    id: 'zed',
    label: 'Zed',
    slug: 'zed',
    location: 'settings.json (language_models.openai_compatible)',
    protocols: ['openai_chat'],
    snippetLabel: 'Zed settings.json 片段',
    steps: [
      '将下列配置合并到 Zed 的 settings.json 中。',
      '不要把 Key 写进 JSON，通过 LLM Providers 面板或环境变量提供。',
    ],
    buildSnippet: (c) => JSON.stringify(
      {
        language_models: {
          openai_compatible: {
            [`tm_${c.providerId.replace(/-/g, '_')}`]: {
              api_url: c.baseUrl,
              available_models: [
                {
                  name: c.sampleModel,
                  display_name: `${c.sampleModel} (TokenMeter)`,
                  max_tokens: 64000,
                },
              ],
            },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'zcode',
    label: 'ZCode',
    slug: 'zcode',
    location: '模型设置界面 或 ~/.zcode/v2/config.json',
    protocols: ['openai_chat'],
    snippetLabel: 'ZCode 参数',
    steps: [
      '在聊天框底部 Manage models → Add Provider 中添加自定义厂商。',
      'API 格式选择 Chat Completions (/chat/completions)，填入 Base URL。',
    ],
    note: '若直接编辑配置文件，请先彻底关闭 ZCode，避免退出时覆盖。',
    buildSnippet: (c) => `API Format: Chat Completions (/chat/completions)
Base URL:   ${c.baseUrl}
API Key:    <你的 ${c.providerName} API Key>
Model ID:   ${c.sampleModel}`,
  },
  {
    id: 'dsh',
    label: 'DeepSeek Harness',
    slug: 'dsh',
    location: 'dsh Web UI → Settings → Models → Custom Provider',
    protocols: ['openai_chat'],
    snippetLabel: 'dsh 自定义提供商',
    steps: [
      '打开 DeepSeek Harness (dsh) 本地 Web UI。',
      '进入 Settings → Models → Custom Provider，填入 Base URL 与真实 Key。',
    ],
    buildSnippet: (c) => `Provider ID: ${c.providerId}
Base URL:    ${c.baseUrl}
API Key:     <你的 ${c.providerName} API Key>`,
  },
  {
    id: 'deepcode',
    label: 'Deep Code CLI',
    slug: 'deepcode',
    location: '~/.deepcode/settings.json',
    protocols: ['openai_chat'],
    snippetLabel: 'settings.json 片段',
    steps: ['编辑 ~/.deepcode/settings.json，将 BASE_URL 指向 TokenMeter 代理地址。'],
    buildSnippet: (c) => JSON.stringify(
      {
        env: {
          MODEL: c.sampleModel,
          BASE_URL: c.baseUrl,
          API_KEY: `<你的 ${c.providerName} API Key>`,
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'dify',
    label: 'Dify (自部署)',
    slug: 'dify',
    location: '设置 → 模型供应商 → OpenAI-API-compatible 插件',
    protocols: ['openai_chat'],
    snippetLabel: 'Dify 自部署参数',
    steps: [
      '仅支持本机/自部署实例（Dify 云端无法访问 127.0.0.1）。',
      '裸机使用 127.0.0.1；Docker 环境请查阅 docs/integrations.ZH.md 中的网络说明。',
    ],
    buildSnippet: (c) => `# 裸机自部署:
API Base URL: ${c.baseUrl}
# Docker 自部署 (需宿主机网络/转发):
API Base URL: http://host.docker.internal:${c.port}/${c.toolSlug}/${c.providerId}
Model Name:   ${c.sampleModel}`,
  },
  {
    id: 'n8n',
    label: 'n8n (自部署)',
    slug: 'n8n',
    location: 'Credentials → OpenAI → Base URL',
    protocols: ['openai_chat'],
    snippetLabel: 'n8n 自部署参数',
    steps: [
      '在 n8n 中打开或新建 OpenAI 凭据。',
      '将 Base URL 修改为下方代理地址并填入真实 API Key。',
    ],
    buildSnippet: (c) => `# 裸机自部署 Base URL:
${c.baseUrl}
# Docker 自部署 (需宿主机网络/转发):
http://host.docker.internal:${c.port}/${c.toolSlug}/${c.providerId}`,
  },
  {
    id: 'sdk-openai',
    label: 'OpenAI SDK 脚本',
    slug: 'script',
    location: 'Python / TypeScript 初始化参数',
    protocols: ['openai_chat', 'openai_responses'],
    snippetLabel: 'Python / TS 代码示例',
    steps: [
      '直接将 SDK 的 base_url / baseURL 指向下方地址。',
      '开启 Inject stream usage 后，流式请求会自动补齐 include_usage。',
    ],
    buildSnippet: (c) => `# Python
from openai import OpenAI
client = OpenAI(
    base_url="${c.baseUrl}",
    api_key="<你的 ${c.providerName} API Key>",
)

// TypeScript / Node.js
import OpenAI from "openai";
const client = new OpenAI({
  baseURL: "${c.baseUrl}",
  apiKey: process.env.${c.envKeyName},
});`,
  },
  {
    id: 'sdk-anthropic',
    label: 'Anthropic SDK 脚本',
    slug: 'script',
    location: 'Python / TypeScript 初始化参数',
    protocols: ['anthropic_messages'],
    snippetLabel: 'Anthropic SDK 示例',
    steps: [
      '不要在 base_url 末尾添加 /v1，SDK 会自动拼接 /v1/messages。',
      '请确保所选厂商协议为 anthropic_messages（如 anthropic 或 zhipu-glm-anthropic）。',
    ],
    buildSnippet: (c) => `import anthropic

client = anthropic.Anthropic(
    base_url="${c.baseUrl}",  # 不要加 /v1
    api_key="<你的 ${c.providerName} API Key>",
)

msg = client.messages.create(
    model="${c.sampleModel}",
    max_tokens=1024,
    messages=[{"role": "user", "content": "你好"}],
)`,
  },
];

export const UNSUPPORTED_TOOLS = [
  {
    name: 'Cursor',
    reason: '自定义 Base URL 请求会经由 Cursor 云端服务器转发，无法访问本机 127.0.0.1。',
  },
  {
    name: 'Windsurf',
    reason: '未提供任意自定义 Base URL，BYOK 请求经厂商云端转发，无法连接本机 127.0.0.1。',
  },
] as const;

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  openai_chat: 'OpenAI Chat',
  openai_responses: 'OpenAI Responses',
  anthropic_messages: 'Anthropic Messages',
  gemini: 'Gemini Native',
};
