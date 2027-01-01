import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../stores/useStore';
import type { PricingRule } from '../../types';
import type { ToastKind } from '../ToastBanner';

interface PricingSectionProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

export default function PricingSection({ onToast }: PricingSectionProps) {
  const { pricing, savePricing, loading } = useStore();
  const [rules, setRules] = useState<PricingRule[]>(() => pricing.rules.map((r) => ({ ...r })));
  const [query, setQuery] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setRules(pricing.rules.map((r) => ({ ...r })));
    }
  }, [pricing, dirty]);

  const filteredIndexes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rules
      .map((r, idx) => ({ r, idx }))
      .filter(({ r }) => {
        if (!q) return true;
        return (
          r.pattern.toLowerCase().includes(q) ||
          (r.provider ?? '').toLowerCase().includes(q) ||
          r.currency.toLowerCase().includes(q)
        );
      })
      .map(({ idx }) => idx);
  }, [rules, query]);

  const updateRule = (idx: number, patch: Partial<PricingRule>) => {
    setDirty(true);
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const parseNullableNumber = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const handleAddRule = () => {
    setDirty(true);
    setQuery('');
    setRules((prev) => [
      {
        provider: '',
        pattern: 'custom-model*',
        currency: 'CNY',
        input: null,
        input_cache_hit: null,
        cache_write: null,
        output: null,
      },
      ...prev,
    ]);
  };

  const handleRemoveRule = (idx: number) => {
    setDirty(true);
    setRules((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    const normalized = rules
      .filter((r) => r.pattern.trim().length > 0)
      .map((r) => ({
        ...r,
        provider: r.provider?.trim() || undefined,
        pattern: r.pattern.trim(),
        currency: r.currency.trim().toUpperCase() || 'CNY',
      }));
    try {
      await savePricing({
        updatedAt: new Date().toISOString().slice(0, 10),
        rules: normalized,
      });
      setDirty(false);
      onToast(`已保存 ${normalized.length} 条定价规则`, 'ok');
    } catch {
      onToast('保存价格表失败', 'error');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
        <span>单位：每 1M (百万) Token</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleAddRule}
            className="rounded-md border border-line bg-surface-card px-2 py-1 text-[10px] text-ink-primary hover:bg-surface-hover"
          >
            + 新增规则
          </button>
          <button
            type="button"
            disabled={loading || !dirty}
            onClick={() => {
              void handleSave();
            }}
            className="rounded-md border border-accent/40 bg-accent/20 px-2.5 py-1 text-[10px] font-medium text-accent hover:bg-accent/30 disabled:opacity-45"
          >
            {loading ? '保存中…' : '保存价格'}
          </button>
        </div>
      </div>

      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="筛选厂商或模型 ID…"
        className="w-full rounded-lg border border-line bg-surface-well px-2.5 py-1.5 text-[11px] text-ink-primary placeholder:text-ink-muted focus:border-accent/60 focus:outline-none"
      />

      {filteredIndexes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-card p-5 text-center text-[11px] text-ink-muted">
          没有匹配的定价规则
        </div>
      ) : (
        <div className="space-y-1.5">
          {filteredIndexes.slice(0, 80).map((idx) => {
            const rule = rules[idx];
            return (
              <div
                key={`${idx}-${rule.provider ?? 'any'}`}
                className="rounded-lg bg-surface-card border border-line-subtle p-2 space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={rule.provider ?? ''}
                    onChange={(e) => updateRule(idx, { provider: e.target.value })}
                    placeholder="任意"
                    className="w-[74px] shrink-0 rounded border border-line bg-surface-well px-1.5 py-1 font-mono text-[10px] text-ink-secondary focus:border-accent/60 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={rule.pattern}
                    onChange={(e) => updateRule(idx, { pattern: e.target.value })}
                    placeholder="模型 glob"
                    className="flex-1 min-w-0 rounded border border-line bg-surface-well px-1.5 py-1 font-mono text-[10px] text-ink-primary focus:border-accent/60 focus:outline-none"
                  />
                  <select
                    value={rule.currency}
                    onChange={(e) => updateRule(idx, { currency: e.target.value })}
                    className="w-[54px] shrink-0 rounded border border-line bg-surface-well px-1 py-1 font-mono text-[10px] text-cost focus:border-accent/60 focus:outline-none"
                  >
                    <option value="CNY">CNY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => handleRemoveRule(idx)}
                    className="shrink-0 rounded px-1 py-0.5 text-[11px] text-ink-muted hover:text-status-error"
                    title="删除此规则"
                  >
                    ×
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="block text-[9px] text-token-input">输入</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={rule.input ?? ''}
                      onChange={(e) =>
                        updateRule(idx, { input: parseNullableNumber(e.target.value) })
                      }
                      placeholder="未定价"
                      className="w-full rounded border border-line bg-surface-well px-1.5 py-1 font-mono text-[10px] tabular-nums text-ink-primary placeholder:text-ink-muted/60 focus:border-token-input/60 focus:outline-none"
                    />
                  </label>

                  <label className="space-y-0.5">
                    <span className="block text-[9px] text-token-cache">缓存命中</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={rule.input_cache_hit ?? ''}
                      onChange={(e) =>
                        updateRule(idx, {
                          input_cache_hit: parseNullableNumber(e.target.value),
                        })
                      }
                      placeholder="同输入"
                      className="w-full rounded border border-line bg-surface-well px-1.5 py-1 font-mono text-[10px] tabular-nums text-ink-primary placeholder:text-ink-muted/60 focus:border-token-cache/60 focus:outline-none"
                    />
                  </label>

                  <label className="space-y-0.5">
                    <span className="block text-[9px] text-token-output">输出</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={rule.output ?? ''}
                      onChange={(e) =>
                        updateRule(idx, { output: parseNullableNumber(e.target.value) })
                      }
                      placeholder="未定价"
                      className="w-full rounded border border-line bg-surface-well px-1.5 py-1 font-mono text-[10px] tabular-nums text-ink-primary placeholder:text-ink-muted/60 focus:border-token-output/60 focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            );
          })}
          {filteredIndexes.length > 80 && (
            <div className="text-center text-[10px] text-ink-muted py-1">
              仅显示前 80 条，请使用上方搜索框缩小范围
            </div>
          )}
        </div>
      )}
    </div>
  );
}
