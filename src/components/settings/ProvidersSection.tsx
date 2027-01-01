import { useState } from 'react';
import { useStore } from '../../stores/useStore';
import type { Protocol, ProviderConfig, ProviderPreset } from '../../types';
import { PROTOCOL_LABELS } from '../../utils/snippets';
import type { ToastKind } from '../ToastBanner';

interface ProvidersSectionProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

const EMPTY_FORM: ProviderConfig = {
  id: '',
  name: '',
  baseUrl: '',
  protocol: 'openai_chat',
  currency: 'CNY',
  injectStreamUsage: true,
  balanceAdapter: undefined,
};

const BALANCE_ADAPTERS = [
  { value: '', label: '无余额接口' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'kimi', label: 'Kimi (Moonshot)' },
  { value: 'siliconflow', label: 'SiliconFlow' },
  { value: 'openrouter', label: 'OpenRouter' },
];

export default function ProvidersSection({ onToast }: ProvidersSectionProps) {
  const { config, presets, upsertProvider, deleteProvider, loading } = useStore();
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [presetPick, setPresetPick] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const openAdd = () => {
    setIsNew(true);
    setPresetPick('');
    setLocalError(null);
    setEditing({ ...EMPTY_FORM });
  };

  const openEdit = (p: ProviderConfig) => {
    setIsNew(false);
    setPresetPick('');
    setLocalError(null);
    setEditing({ ...p });
  };

  const applyPreset = (presetId: string) => {
    setPresetPick(presetId);
    const p: ProviderPreset | undefined = presets.find((x) => x.id === presetId);
    if (!p) return;
    setEditing({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      protocol: p.protocol,
      currency: p.currency,
      injectStreamUsage: p.injectStreamUsage,
      balanceAdapter: p.balanceAdapter,
    });
    setLocalError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const clean: ProviderConfig = {
      ...editing,
      id: editing.id.trim().toLowerCase(),
      name: editing.name.trim(),
      baseUrl: editing.baseUrl.trim().replace(/\/+$/, ''),
      currency: editing.currency.trim().toUpperCase() || 'CNY',
      balanceAdapter: editing.balanceAdapter?.trim() || undefined,
    };

    if (!clean.id || !/^[a-z0-9][a-z0-9_-]*$/.test(clean.id)) {
      setLocalError('厂商 ID 仅支持小写字母、数字、连字符和下划线');
      return;
    }
    if (!clean.name) {
      setLocalError('请填写显示名称');
      return;
    }
    if (!/^https?:\/\/.+/.test(clean.baseUrl)) {
      setLocalError('Base URL 需以 http:// 或 https:// 开头');
      return;
    }

    setLocalError(null);
    try {
      await upsertProvider(clean);
      onToast(isNew ? `已添加 ${clean.name}` : `已保存 ${clean.name}`, 'ok');
      setEditing(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string, name: string) => {
    try {
      await deleteProvider(id);
      setConfirmDeleteId(null);
      onToast(`已删除 ${name}`, 'info');
    } catch {
      onToast('删除厂商失败', 'error');
    }
  };

  if (editing) {
    return (
      <form
        onSubmit={(e) => {
          void handleSave(e);
        }}
        className="rounded-xl bg-surface-card border border-line-subtle p-3 space-y-2.5 animate-fade-in"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink-primary">
            {isNew ? '添加厂商' : `编辑厂商 · ${editing.id}`}
          </span>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setLocalError(null);
            }}
            className="text-[11px] text-ink-muted hover:text-ink-primary"
          >
            取消
          </button>
        </div>

        {isNew && presets.length > 0 && (
          <label className="block space-y-1">
            <span className="text-[10px] text-ink-muted">从内置预设填充</span>
            <select
              value={presetPick}
              onChange={(e) => applyPreset(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
            >
              <option value="">自定义厂商…</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">厂商 ID（路由标识）</span>
            <input
              type="text"
              value={editing.id}
              disabled={!isNew}
              onChange={(e) => setEditing({ ...editing, id: e.target.value })}
              placeholder="deepseek"
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 font-mono text-[11px] text-ink-primary disabled:opacity-60 focus:border-accent/60 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">显示名称</span>
            <input
              type="text"
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="DeepSeek"
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[10px] text-ink-muted">上游 Base URL</span>
          <input
            type="text"
            value={editing.baseUrl}
            onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
            placeholder="https://api.deepseek.com"
            className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 font-mono text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">协议</span>
            <select
              value={editing.protocol}
              onChange={(e) =>
                setEditing({ ...editing, protocol: e.target.value as Protocol })
              }
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
            >
              {(Object.keys(PROTOCOL_LABELS) as Protocol[]).map((proto) => (
                <option key={proto} value={proto}>
                  {PROTOCOL_LABELS[proto]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">币种</span>
            <select
              value={editing.currency}
              onChange={(e) => setEditing({ ...editing, currency: e.target.value })}
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 font-mono text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
            >
              <option value="CNY">CNY (¥)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="HKD">HKD (HK$)</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[10px] text-ink-muted">官方余额适配器</span>
          <select
            value={editing.balanceAdapter ?? ''}
            onChange={(e) =>
              setEditing({ ...editing, balanceAdapter: e.target.value || undefined })
            }
            className="w-full rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
          >
            {BALANCE_ADAPTERS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center justify-between gap-2 rounded-lg bg-surface-well border border-line-subtle px-2.5 py-2 cursor-pointer">
          <div>
            <div className="text-[11px] text-ink-primary">自动注入 include_usage</div>
            <div className="text-[9px] text-ink-muted">
              openai_chat 流式请求自动补齐 stream_options.include_usage
            </div>
          </div>
          <input
            type="checkbox"
            checked={editing.injectStreamUsage}
            onChange={(e) =>
              setEditing({ ...editing, injectStreamUsage: e.target.checked })
            }
            className="accent-sky-400 h-3.5 w-3.5"
          />
        </label>

        {localError && (
          <div className="rounded-lg border border-status-error/30 bg-status-error/10 px-2.5 py-1.5 text-[10px] text-status-error">
            {localError}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setLocalError(null);
            }}
            className="rounded-lg border border-line bg-surface-well px-3 py-1.5 text-[11px] text-ink-secondary hover:bg-surface-hover"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={loading}
            className="rounded-lg border border-accent/40 bg-accent/20 px-3 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/30 disabled:opacity-50"
          >
            {loading ? '保存中…' : '保存厂商'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-ink-muted">
          已配置 {config.providers.length} 个厂商
        </span>
        <button
          type="button"
          onClick={openAdd}
          className="rounded-lg border border-accent/35 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25 transition-colors"
        >
          + 添加厂商
        </button>
      </div>

      {config.providers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-card p-5 text-center space-y-2">
          <div className="text-[11px] text-ink-muted">还没有配置任何上游厂商</div>
          <button
            type="button"
            onClick={openAdd}
            className="rounded-lg border border-accent/35 bg-accent/15 px-3 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/25"
          >
            从内置预设添加
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          {config.providers.map((p) => (
            <div
              key={p.id}
              className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-ink-primary">
                      {p.name}
                    </span>
                    <span className="shrink-0 rounded bg-surface-well border border-line-subtle px-1 py-px font-mono text-[9px] text-ink-muted">
                      {p.id}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[10px] text-ink-muted">
                    {p.baseUrl}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="rounded border border-line bg-surface-well px-2 py-0.5 text-[10px] text-ink-secondary hover:bg-surface-hover hover:text-ink-primary"
                  >
                    编辑
                  </button>
                  {confirmDeleteId === p.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          void handleDelete(p.id, p.name);
                        }}
                        className="rounded bg-status-error/20 border border-status-error/40 px-1.5 py-0.5 text-[10px] font-medium text-status-error hover:bg-status-error/30"
                      >
                        确认
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded px-1 py-0.5 text-[10px] text-ink-muted hover:text-ink-primary"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(p.id)}
                      className="rounded border border-transparent px-1.5 py-0.5 text-[10px] text-ink-muted hover:border-status-error/30 hover:bg-status-error/10 hover:text-status-error"
                    >
                      删除
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[9px]">
                <span className="rounded bg-surface-well px-1.5 py-0.5 font-mono text-ink-secondary">
                  {PROTOCOL_LABELS[p.protocol]}
                </span>
                <span className="rounded bg-cost-soft px-1.5 py-0.5 font-mono text-cost">
                  {p.currency}
                </span>
                {p.balanceAdapter && (
                  <span className="rounded bg-status-ok/10 px-1.5 py-0.5 text-status-ok">
                    支持余额查询
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
