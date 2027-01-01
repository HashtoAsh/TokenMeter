import { useMemo, useState } from 'react';
import { useStore } from '../stores/useStore';
import {
  formatClockTime,
  formatLatency,
  formatMoney,
  formatTokens,
  isRecordUnpriced,
} from '../utils/money';
import type { ToastKind } from './ToastBanner';

interface RequestsTabProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

export default function RequestsTab({ onToast }: RequestsTabProps) {
  const { requests, config, pricing, overviewRange, fetchRequests, exportCsv } = useStore();
  const [providerFilter, setProviderFilter] = useState('');
  const [toolFilter, setToolFilter] = useState('');
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const providerOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const p of config.providers) ids.add(p.id);
    for (const r of requests) ids.add(r.providerId);
    return Array.from(ids).sort();
  }, [config.providers, requests]);

  const toolOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of requests) set.add(r.tool);
    return Array.from(set).sort();
  }, [requests]);

  const filtered = useMemo(
    () =>
      requests.filter((r) => {
        if (providerFilter && r.providerId !== providerFilter) return false;
        if (toolFilter && r.tool !== toolFilter) return false;
        return true;
      }),
    [requests, providerFilter, toolFilter],
  );

  const applyFilter = async (nextProvider: string, nextTool: string) => {
    setProviderFilter(nextProvider);
    setToolFilter(nextTool);
    setRefreshing(true);
    try {
      await fetchRequests({
        limit: 100,
        providerId: nextProvider || undefined,
        tool: nextTool || undefined,
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleLoadMore = async () => {
    if (requests.length === 0) return;
    setRefreshing(true);
    try {
      const oldestTs = Math.min(...requests.map((r) => r.ts));
      await fetchRequests({
        limit: 100,
        before: oldestTs,
        providerId: providerFilter || undefined,
        tool: toolFilter || undefined,
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const csv = await exportCsv(overviewRange);
      const lines = Math.max(0, csv.trim().split('\n').length - 1);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `tokenmeter-${overviewRange}-${dateStr}.csv`;

      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      onToast(`已导出 ${lines} 条记录 (${filename})`, 'ok');
    } catch {
      onToast('导出 CSV 失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  const providerLabel = (id: string) =>
    config.providers.find((p) => p.id === id)?.name ?? id;

  return (
    <div className="space-y-2.5 pb-3 animate-fade-in">
      {/* Compact filter + action bar */}
      <div className="flex items-center gap-1.5">
        <select
          aria-label="按厂商筛选"
          value={providerFilter}
          onChange={(e) => {
            void applyFilter(e.target.value, toolFilter);
          }}
          className="flex-1 min-w-0 rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
        >
          <option value="">全部厂商</option>
          {providerOptions.map((id) => (
            <option key={id} value={id}>
              {providerLabel(id)}
            </option>
          ))}
        </select>

        <select
          aria-label="按工具筛选"
          value={toolFilter}
          onChange={(e) => {
            void applyFilter(providerFilter, e.target.value);
          }}
          className="flex-1 min-w-0 rounded-lg border border-line bg-surface-well px-2 py-1.5 text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
        >
          <option value="">全部工具</option>
          {toolOptions.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={exporting}
          onClick={() => {
            void handleExportCsv();
          }}
          className="shrink-0 rounded-lg border border-line bg-surface-card px-2.5 py-1.5 text-[11px] font-medium text-ink-primary hover:border-accent/40 hover:bg-surface-hover disabled:opacity-50 transition-colors"
          title={`导出当前范围 (${overviewRange}) 的 CSV`}
        >
          {exporting ? '导出中…' : '导出 CSV'}
        </button>
      </div>

      {/* Live indicator row */}
      <div className="flex items-center justify-between px-0.5 text-[10px] text-ink-muted">
        <span className="tabular-nums">
          显示 {filtered.length} 条{refreshing ? ' · 更新中…' : ''}
        </span>
        <button
          type="button"
          onClick={() => {
            void applyFilter(providerFilter, toolFilter);
          }}
          className="text-ink-secondary hover:text-accent transition-colors"
        >
          刷新
        </button>
      </div>

      {/* Request rows */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-card px-4 py-8 text-center text-[11px] text-ink-muted">
          {providerFilter || toolFilter ? '没有匹配的请求记录' : '尚无请求流水，等待代理接收流量…'}
        </div>
      ) : (
        <div className="space-y-1.5">
          {filtered.map((rec) => {
            const isError = rec.status >= 400 || Boolean(rec.error);
            const unpriced = isRecordUnpriced(rec, pricing.rules);
            return (
              <div
                key={rec.id}
                className={`rounded-lg border px-2.5 py-2 space-y-1 transition-colors ${
                  isError
                    ? 'border-status-error/30 bg-status-error/[0.06]'
                    : 'border-line-subtle bg-surface-card hover:border-line'
                }`}
              >
                {/* Row 1: time, tool, model, cost */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="shrink-0 font-mono text-[10px] text-ink-muted tabular-nums">
                      {formatClockTime(rec.ts)}
                    </span>
                    <span className="shrink-0 rounded bg-accent-soft border border-accent/25 px-1.5 py-px font-mono text-[9px] font-medium text-accent">
                      {rec.tool}
                    </span>
                    <span
                      className="truncate text-[11px] font-medium text-ink-primary"
                      title={`${providerLabel(rec.providerId)} / ${rec.model}`}
                    >
                      {rec.model || providerLabel(rec.providerId)}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[11px] font-semibold tabular-nums ${
                      unpriced || (isError && rec.cost <= 0)
                        ? 'text-ink-muted font-normal text-[10px]'
                        : 'text-cost'
                    }`}
                  >
                    {unpriced
                      ? '未定价'
                      : isError && rec.cost <= 0
                        ? '—'
                        : formatMoney(rec.cost, rec.currency)}
                  </span>
                </div>

                {/* Row 2: provider, key mask, stream badge, latency, status */}
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <div className="flex items-center gap-1.5 min-w-0 text-ink-muted">
                    <span className="truncate">{providerLabel(rec.providerId)}</span>
                    {rec.keyMask && (
                      <span className="shrink-0 font-mono text-[9px] text-ink-muted/80 bg-surface-well px-1 rounded">
                        {rec.keyMask}
                      </span>
                    )}
                    {rec.stream && (
                      <span className="shrink-0 text-[9px] text-ink-muted">SSE</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-mono text-[9px] tabular-nums">
                    <span className="text-ink-secondary">{formatLatency(rec.latencyMs)}</span>
                    <span
                      className={`rounded px-1 py-px font-medium ${
                        isError
                          ? 'bg-status-error/15 text-status-error'
                          : 'bg-status-ok/10 text-status-ok'
                      }`}
                    >
                      {rec.status || 'ERR'}
                    </span>
                  </div>
                </div>

                {/* Row 3: tokens breakdown using fixed semantic colors */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[9px] tabular-nums pt-0.5 border-t border-line-subtle/70">
                  <span className="text-token-input">入 {formatTokens(rec.input)}</span>
                  <span className={rec.cachedInput > 0 ? 'text-token-cache' : 'text-ink-muted/60'}>
                    缓 {formatTokens(rec.cachedInput)}
                  </span>
                  <span className="text-token-output">出 {formatTokens(rec.output)}</span>
                  {rec.reasoning > 0 && (
                    <span className="text-token-reasoning">推 {formatTokens(rec.reasoning)}</span>
                  )}
                </div>

                {/* Optional error detail */}
                {rec.error && (
                  <div className="text-[10px] text-status-error/90 break-words select-text leading-snug">
                    {rec.error}
                  </div>
                )}
              </div>
            );
          })}

          {requests.length >= 50 && (
            <button
              type="button"
              disabled={refreshing}
              onClick={() => {
                void handleLoadMore();
              }}
              className="w-full rounded-lg border border-line bg-surface-well py-1.5 text-[11px] text-ink-secondary hover:bg-surface-hover hover:text-ink-primary disabled:opacity-50 transition-colors"
            >
              {refreshing ? '加载中…' : '加载更早记录'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
