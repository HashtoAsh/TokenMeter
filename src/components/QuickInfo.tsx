import { useEffect, useState } from 'react';
import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import {
  formatMoney,
  formatPercent,
  formatRelativeTime,
  formatTokens,
  isLowBalance,
  parseBalanceMeta,
} from '../utils/money';
import { deriveAppStatus, StatusDot } from './StatusDot';

interface QuickInfoProps {
  onClick?: () => void;
}

export default function QuickInfo({ onClick }: QuickInfoProps) {
  const { config, overview, proxyStatus, balances, dockSide } = useStore();
  const dragProps = useWindowDrag();
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick every 5s so "N 秒前" stays accurate without excessive renders
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const status = deriveAppStatus(proxyStatus, config, overview, nowMs);
  const totals = overview?.totalsByCurrency ?? [];

  const totalInput = totals.reduce((s, t) => s + t.input, 0);
  const totalCached = totals.reduce((s, t) => s + t.cachedInput, 0);
  const totalOutput = totals.reduce((s, t) => s + t.output, 0);
  const totalTokens = totalInput + totalOutput;

  // Top 3 providers by tokens (currency-safe: never sum costs across mixed currencies)
  const providerMap = new Map<string, { id: string; requests: number; tokens: number; costs: Map<string, number> }>();
  for (const item of overview?.byProvider ?? []) {
    const entry = providerMap.get(item.providerId) ?? {
      id: item.providerId,
      requests: 0,
      tokens: 0,
      costs: new Map<string, number>(),
    };
    entry.requests += item.requests;
    entry.tokens += item.input + item.output;
    entry.costs.set(item.currency, (entry.costs.get(item.currency) ?? 0) + item.cost);
    providerMap.set(item.providerId, entry);
  }
  const topProviders = Array.from(providerMap.values())
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests)
    .slice(0, 3);
  const maxProvTokens = Math.max(1, topProviders[0]?.tokens ?? 1);

  // Top 3 tools by requests / tokens
  const toolMap = new Map<string, { tool: string; requests: number; tokens: number }>();
  for (const item of overview?.byTool ?? []) {
    const entry = toolMap.get(item.tool) ?? { tool: item.tool, requests: 0, tokens: 0 };
    entry.requests += item.requests;
    entry.tokens += item.input + item.output;
    toolMap.set(item.tool, entry);
  }
  const topTools = Array.from(toolMap.values())
    .sort((a, b) => b.tokens - a.tokens || b.requests - a.requests)
    .slice(0, 3);
  const maxToolTokens = Math.max(1, topTools[0]?.tokens ?? 1);

  const visibleBalances = balances
    .filter((b) => {
      const meta = parseBalanceMeta(b.rawJson);
      return !meta.unsupported;
    })
    .slice(0, 3);

  const providerName = (id: string) =>
    config.providers.find((p) => p.id === id)?.name ?? id;

  const animClass = dockSide === 'left' ? 'animate-slide-in-left' : 'animate-slide-in-right';

  return (
    <div
      onPointerDown={dragProps}
      onClick={onClick}
      className={`h-screen w-full glass-panel rounded-xl shadow-overlay text-ink-primary flex flex-col p-3 cursor-pointer overflow-hidden ${animClass}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-line-subtle cursor-move shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent/15 border border-accent/30 text-[10px] font-bold text-accent">
            T
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-ink-primary truncate">
            TokenMeter
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-well px-2 py-0.5 text-[10px] font-medium text-ink-secondary whitespace-nowrap">
          <StatusDot tone={status.tone} size="sm" />
          {status.label}
        </span>
      </div>

      {/* Main body */}
      <div className="flex-1 min-h-0 flex flex-col gap-2 pt-2 overflow-hidden">
        {/* Today spend separated by currency */}
        <div className="rounded-lg bg-surface-card border border-line-subtle px-2.5 py-2 space-y-1 shrink-0">
          <div className="flex items-center justify-between text-[10px] text-ink-muted">
            <span>今日花费</span>
            <span className="tabular-nums">
              {formatRelativeTime(overview?.lastRequestTs, nowMs)}
            </span>
          </div>

          {totals.length > 0 ? (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              {totals.map((t) => (
                <div key={t.currency} className="flex items-baseline gap-1">
                  <span className="font-mono text-[18px] font-semibold leading-tight tracking-tight text-cost tabular-nums">
                    {formatMoney(t.cost, t.currency)}
                  </span>
                  <span className="text-[9px] font-medium text-ink-muted uppercase">
                    {t.currency}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-ink-muted py-0.5">今日暂无请求记录</div>
          )}

          {/* Mini KPI strip */}
          <div className="flex items-center gap-2.5 pt-1 border-t border-line-subtle text-[10px] tabular-nums">
            <span className="text-ink-secondary">
              请求 <strong className="font-mono text-ink-primary">{overview?.totalRequests ?? 0}</strong>
            </span>
            <span className="text-ink-secondary">
              Token <strong className="font-mono text-token-input">{formatTokens(totalTokens)}</strong>
            </span>
            <span className="text-ink-secondary">
              缓存 <strong className="font-mono text-token-cache">{formatPercent(totalCached, totalInput)}</strong>
            </span>
            {(overview?.totalErrors ?? 0) > 0 && (
              <span className="ml-auto text-status-error font-mono font-medium">
                {overview?.totalErrors} 错误
              </span>
            )}
          </div>
        </div>

        {/* Top 3 Providers & Top 3 Tools */}
        <div className="grid grid-cols-2 gap-2 shrink-0">
          <div className="rounded-lg bg-surface-well border border-line-subtle p-2 flex flex-col">
            <div className="text-[10px] font-medium text-ink-muted mb-1">厂商 Top 3</div>
            {topProviders.length > 0 ? (
              <div className="space-y-1.5">
                {topProviders.map((p) => {
                  const singleCur = p.costs.size === 1 ? Array.from(p.costs.entries())[0] : null;
                  const shortName = providerName(p.id).replace(/\s*\([^)]*\)\s*/g, '').trim();
                  return (
                    <div key={p.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-1 text-[10px] leading-tight">
                        <span className="truncate text-ink-primary">{shortName}</span>
                        <span className="shrink-0 font-mono text-cost tabular-nums">
                          {singleCur ? formatMoney(singleCur[1], singleCur[0]) : formatTokens(p.tokens)}
                        </span>
                      </div>
                      <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-token-input/80"
                          style={{ width: `${Math.max(8, Math.round((p.tokens / maxProvTokens) * 100))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-5 text-center text-[10px] text-ink-muted">
                暂无数据
              </div>
            )}
          </div>

          <div className="rounded-lg bg-surface-well border border-line-subtle p-2 flex flex-col">
            <div className="text-[10px] font-medium text-ink-muted mb-1">工具 Top 3</div>
            {topTools.length > 0 ? (
              <div className="space-y-1.5">
                {topTools.map((t) => (
                  <div key={t.tool} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-1 text-[10px] leading-tight">
                      <span className="truncate font-mono text-ink-primary">{t.tool}</span>
                      <span className="shrink-0 font-mono text-token-output tabular-nums">
                        {t.requests}次
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-token-output/80"
                        style={{ width: `${Math.max(8, Math.round((t.tokens / maxToolTokens) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-5 text-center text-[10px] text-ink-muted">
                暂无数据
              </div>
            )}
          </div>
        </div>

        {/* Key balances */}
        {visibleBalances.length > 0 && (
          <div className="rounded-lg bg-surface-well border border-line-subtle px-2.5 py-1.5 space-y-1 shrink-0 mt-auto">
            <div className="text-[10px] font-medium text-ink-muted">官方余额</div>
            <div className="space-y-0.5">
              {visibleBalances.map((b) => {
                const meta = parseBalanceMeta(b.rawJson);
                const low = !meta.error && isLowBalance(b.balance, b.currency);
                return (
                  <div
                    key={`${b.providerId}-${b.currency}`}
                    className="flex items-center justify-between gap-2 text-[11px] leading-tight"
                  >
                    <span className="truncate text-ink-secondary">{providerName(b.providerId)}</span>
                    {meta.error ? (
                      <span className="shrink-0 text-[10px] text-status-error">查询失败</span>
                    ) : (
                      <span
                        className={`shrink-0 font-mono font-medium tabular-nums ${
                          low ? 'text-status-error' : 'text-status-ok'
                        }`}
                      >
                        {low ? '⚠ ' : ''}
                        {formatMoney(b.balance, b.currency)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="pt-1.5 mt-1.5 border-t border-line-subtle flex items-center justify-between text-[10px] text-ink-muted shrink-0">
        <span className="font-mono tabular-nums">
          {proxyStatus.running ? `127.0.0.1:${config.proxy.port}` : '代理未运行'}
        </span>
        <span className="text-ink-secondary">点击展开详情 →</span>
      </div>
    </div>
  );
}
