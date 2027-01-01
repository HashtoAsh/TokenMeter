import { useMemo, useState } from 'react';
import { useStore } from '../stores/useStore';
import {
  buildSnippetContext,
  PROTOCOL_LABELS,
  TOOL_INTEGRATIONS,
  UNSUPPORTED_TOOLS,
} from '../utils/snippets';
import { StatusDot, type HealthTone } from './StatusDot';
import type { ToastKind } from './ToastBanner';

interface ConnectTabProps {
  onToast: (text: string, kind?: ToastKind) => void;
  onOpenProviders: () => void;
}

export default function ConnectTab({ onToast, onOpenProviders }: ConnectTabProps) {
  const { config, proxyStatus, restartProxy } = useStore();
  const [selectedToolId, setSelectedToolId] = useState(TOOL_INTEGRATIONS[0].id);
  const [selectedProviderId, setSelectedProviderId] = useState(
    config.providers[0]?.id ?? 'deepseek',
  );
  const [copiedTarget, setCopiedTarget] = useState<'url' | 'snippet' | null>(null);
  const [restarting, setRestarting] = useState(false);

  const selectedTool = useMemo(
    () => TOOL_INTEGRATIONS.find((t) => t.id === selectedToolId) ?? TOOL_INTEGRATIONS[0],
    [selectedToolId],
  );

  const selectedProvider = useMemo(() => {
    if (config.providers.length === 0) return null;
    return (
      config.providers.find((p) => p.id === selectedProviderId) ?? config.providers[0]
    );
  }, [config.providers, selectedProviderId]);

  const ctx = useMemo(
    () => buildSnippetContext(config.proxy.port, selectedTool, selectedProvider),
    [config.proxy.port, selectedTool, selectedProvider],
  );

  const snippet = useMemo(() => selectedTool.buildSnippet(ctx), [selectedTool, ctx]);

  const protocolMismatch =
    selectedProvider !== null && !selectedTool.protocols.includes(selectedProvider.protocol);

  const copyText = async (text: string, target: 'url' | 'snippet') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedTarget(target);
    onToast(target === 'url' ? '已复制代理 Base URL' : '已复制配置片段', 'ok');
    window.setTimeout(() => {
      setCopiedTarget((cur) => (cur === target ? null : cur));
    }, 1800);
  };

  const handleRestart = async () => {
    setRestarting(true);
    try {
      await restartProxy();
      onToast('已重启本地代理', 'ok');
    } catch {
      onToast('重启代理失败', 'error');
    } finally {
      setRestarting(false);
    }
  };

  let proxyTone: HealthTone = 'idle';
  let proxyText = '已禁用';
  if (proxyStatus.error) {
    proxyTone = 'error';
    proxyText = '代理异常';
  } else if (!config.proxy.enabled) {
    proxyTone = 'idle';
    proxyText = '代理已禁用';
  } else if (!proxyStatus.running) {
    proxyTone = 'error';
    proxyText = '未运行';
  } else {
    proxyTone = 'ok';
    proxyText = '运行中';
  }

  return (
    <div className="space-y-3 pb-3 animate-fade-in">
      {/* Real proxy status bar */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <StatusDot tone={proxyTone} size="md" />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-primary">{proxyText}</div>
              <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                127.0.0.1:{config.proxy.port}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={restarting}
            onClick={() => {
              void handleRestart();
            }}
            className="shrink-0 rounded-lg border border-line bg-surface-well px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-accent/40 hover:bg-surface-hover disabled:opacity-50 transition-colors"
          >
            {restarting ? '重启中…' : '重启代理'}
          </button>
        </div>
        {proxyStatus.error && (
          <div className="rounded-md bg-status-error/10 border border-status-error/25 px-2 py-1 text-[10px] text-status-error break-words select-text">
            {proxyStatus.error}
          </div>
        )}
      </div>

      {/* Tool & Provider selectors */}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[10px] font-medium text-ink-muted">工具</span>
          <select
            value={selectedToolId}
            onChange={(e) => setSelectedToolId(e.target.value)}
            className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
          >
            {TOOL_INTEGRATIONS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-[10px] font-medium text-ink-muted">厂商</span>
          <select
            value={selectedProvider?.id ?? ''}
            onChange={(e) => setSelectedProviderId(e.target.value)}
            disabled={config.providers.length === 0}
            className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none disabled:opacity-60"
          >
            {config.providers.length === 0 ? (
              <option value="deepseek">deepseek (示例)</option>
            ) : (
              config.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))
            )}
          </select>
        </label>
      </div>

      {config.providers.length === 0 && (
        <div className="rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-2 text-[10px] text-amber-200 flex items-center justify-between gap-2">
          <span>尚未添加厂商，下方地址以 deepseek 为例。</span>
          <button
            type="button"
            onClick={onOpenProviders}
            className="shrink-0 underline hover:text-white"
          >
            去添加
          </button>
        </div>
      )}

      {protocolMismatch && selectedProvider && (
        <div className="rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-1.5 text-[10px] text-amber-200 leading-snug">
          当前厂商协议为 <code className="font-mono">{PROTOCOL_LABELS[selectedProvider.protocol]}</code>，而{' '}
          {selectedTool.label} 建议使用{' '}
          <code className="font-mono">
            {selectedTool.protocols.map((p) => PROTOCOL_LABELS[p]).join(' / ')}
          </code>
          。
        </div>
      )}

      {/* Instant copyable Base URL */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-ink-muted">代理 Base URL</span>
          <span className="text-ink-muted font-mono">
            {PROTOCOL_LABELS[ctx.protocol]}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <code className="flex-1 min-w-0 truncate rounded-lg bg-surface-well border border-line px-2 py-1.5 font-mono text-[11px] text-accent select-all">
            {ctx.baseUrl}
          </code>
          <button
            type="button"
            onClick={() => {
              void copyText(ctx.baseUrl, 'url');
            }}
            className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              copiedTarget === 'url'
                ? 'border-status-ok/40 bg-status-ok/15 text-status-ok'
                : 'border-accent/35 bg-accent/15 text-accent hover:bg-accent/25'
            }`}
          >
            {copiedTarget === 'url' ? '已复制' : '复制'}
          </button>
        </div>
        <div className="text-[10px] text-ink-muted">
          配置位置：<span className="text-ink-secondary">{selectedTool.location}</span>
        </div>
      </div>

      {/* Ready-to-paste snippet */}
      <div className="rounded-xl bg-surface-card border border-line-subtle overflow-hidden">
        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-line-subtle bg-surface-well/60">
          <span className="text-[10px] font-medium text-ink-secondary">
            {selectedTool.snippetLabel}
          </span>
          <button
            type="button"
            onClick={() => {
              void copyText(snippet, 'snippet');
            }}
            className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
              copiedTarget === 'snippet'
                ? 'bg-status-ok/15 text-status-ok'
                : 'bg-surface-hover text-ink-primary hover:text-accent'
            }`}
          >
            {copiedTarget === 'snippet' ? '已复制 ✓' : '复制片段'}
          </button>
        </div>
        <pre className="tm-scroll overflow-x-auto p-2.5 font-mono text-[10px] leading-relaxed text-ink-primary whitespace-pre select-text">
          {snippet}
        </pre>
      </div>

      {/* Setup steps */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-1.5">
        <div className="text-[10px] font-medium text-ink-muted">接入步骤</div>
        <ol className="space-y-1 text-[11px] text-ink-secondary list-decimal list-inside leading-snug">
          {selectedTool.steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
        {selectedTool.note && (
          <div className="text-[10px] text-ink-muted pt-1 border-t border-line-subtle leading-snug">
            提示：{selectedTool.note}
          </div>
        )}
        <div className="text-[10px] text-ink-muted pt-0.5 leading-snug">
          代理仅转发请求并记录打码指纹（key_mask），不会保存你的真实 API Key。
        </div>
      </div>

      {/* Unsupported tools notice */}
      <div className="rounded-xl bg-surface-well border border-line-subtle p-2.5 space-y-1.5">
        <div className="text-[10px] font-medium text-status-warn">不支持的工具</div>
        {UNSUPPORTED_TOOLS.map((u) => (
          <div key={u.name} className="text-[10px] leading-snug text-ink-muted">
            <span className="font-medium text-ink-secondary">{u.name}</span>：{u.reason}
          </div>
        ))}
      </div>
    </div>
  );
}
