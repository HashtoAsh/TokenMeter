import { useStore } from '../stores/useStore';
import type { OverviewRange } from '../types';
import {
  formatExactInt,
  formatMoney,
  formatPercent,
  formatRelativeTime,
  formatTokens,
  isLowBalance,
  parseBalanceMeta,
} from '../utils/money';
import StackedBarChart from './StackedBarChart';

interface OverviewTabProps {
  onOpenConnect: () => void;
}

const RANGES: { id: OverviewRange; label: string }[] = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '7天' },
  { id: '30d', label: '30天' },
];

export default function OverviewTab({ onOpenConnect }: OverviewTabProps) {
  const { overview, overviewRange, setOverviewRange, config, balances } = useStore();

  const providerLabel = (id: string) =>
    config.providers.find((p) => p.id === id)?.name ?? id;

  const totals = overview?.totalsByCurrency ?? [];
  const totalRequests = overview?.totalRequests ?? 0;
  const totalErrors = overview?.totalErrors ?? 0;

  const sumInput = totals.reduce((s, t) => s + t.input, 0);
  const sumCached = totals.reduce((s, t) => s + t.cachedInput, 0);
  const sumOutput = totals.reduce((s, t) => s + t.output, 0);
  const sumReasoning = totals.reduce((s, t) => s + t.reasoning, 0);
  const sumTokens = sumInput + sumOutput;

  // Group breakdown lists by currency safely (never add USD + CNY costs)
  const providerRows = (overview?.byProvider ?? [])
    .slice()
    .sort((a, b) => b.input + b.output - (a.input + a.output));
  const maxProviderTokens = Math.max(1, ...providerRows.map((r) => r.input + r.output));

  const toolRows = (overview?.byTool ?? [])
    .slice()
    .sort((a, b) => b.requests - a.requests || b.input + b.output - (a.input + a.output));
  const maxToolRequests = Math.max(1, ...toolRows.map((r) => r.requests));

  const budgetDaily = config.budget?.daily;
  const budgetCurrency = (config.budget?.currency || 'CNY').toUpperCase();
  const budgetSpend =
    budgetDaily && budgetDaily > 0 && overviewRange === 'today'
      ? totals.find((t) => t.currency.toUpperCase() === budgetCurrency)?.cost ?? 0
      : null;

  const visibleBalances = balances.filter((b) => !parseBalanceMeta(b.rawJson).unsupported);

  return (
    <div className="space-y-3 pb-3 animate-fade-in">
      {/* Range switcher + last request timestamp */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-surface-well border border-line-subtle p-0.5 text-[11px]">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setOverviewRange(r.id)}
              className={`rounded-md px-3 py-1 font-medium transition-colors ${
                overviewRange === r.id
                  ? 'bg-surface-elevated text-ink-primary shadow-sm'
                  : 'text-ink-muted hover:text-ink-secondary'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-ink-muted tabular-nums">
          最近 {formatRelativeTime(overview?.lastRequestTs)}
        </span>
      </div>

      {/* Multi-currency spend summary */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-3 space-y-2">
        <div className="flex items-center justify-between text-[10px] text-ink-muted">
          <span>{overviewRange === 'today' ? '今日花费（按币种分开统计）' : '周期花费（按币种分开统计）'}</span>
          {totalErrors > 0 && (
            <span className="rounded-full bg-status-error/10 border border-status-error/25 px-1.5 py-0.5 text-[9px] font-mono text-status-error">
              {totalErrors} 错误
            </span>
          )}
        </div>

        {totals.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {totals.map((t) => (
              <div
                key={t.currency}
                className="flex-1 min-w-[120px] rounded-lg bg-surface-well border border-line-subtle px-2.5 py-2"
              >
                <div className="flex items-center justify-between text-[10px] text-ink-muted">
                  <span className="font-mono font-medium uppercase">{t.currency}</span>
                  <span className="tabular-nums">{t.requests} 次</span>
                </div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold leading-tight tracking-tight text-cost tabular-nums">
                  {formatMoney(t.cost, t.currency)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-baseline gap-2 py-0.5">
            <span className="font-mono text-[20px] font-semibold text-ink-muted tabular-nums">
              {formatMoney(0, budgetCurrency)}
            </span>
            <span className="text-[10px] text-ink-muted">暂无计费记录</span>
          </div>
        )}

        {/* Daily budget progress bar */}
        {budgetDaily && budgetDaily > 0 && budgetSpend !== null && (
          <div className="space-y-1 pt-1 border-t border-line-subtle">
            <div className="flex items-center justify-between text-[10px] tabular-nums">
              <span className="text-ink-muted">日预算 ({budgetCurrency})</span>
              <span
                className={`font-mono ${
                  budgetSpend >= budgetDaily
                    ? 'text-status-error font-medium'
                    : budgetSpend >= budgetDaily * 0.8
                      ? 'text-status-warn'
                      : 'text-ink-secondary'
                }`}
              >
                {formatMoney(budgetSpend, budgetCurrency)} / {formatMoney(budgetDaily, budgetCurrency)}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  budgetSpend >= budgetDaily
                    ? 'bg-status-error'
                    : budgetSpend >= budgetDaily * 0.8
                      ? 'bg-status-warn'
                      : 'bg-cost'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((budgetSpend / budgetDaily) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-4 gap-1.5">
        <KpiCell label="请求" value={formatExactInt(totalRequests)} tone="text-ink-primary" />
        <KpiCell label="总 Token" value={formatTokens(sumTokens)} tone="text-token-input" />
        <KpiCell
          label="缓存命中"
          value={formatPercent(sumCached, sumInput)}
          tone="text-token-cache"
        />
        <KpiCell
          label="推理 Token"
          value={sumReasoning > 0 ? formatTokens(sumReasoning) : '0'}
          tone="text-token-reasoning"
        />
      </div>

      {/* Empty State or Chart + Breakdowns */}
      {totalRequests === 0 ? (
        <div className="rounded-xl bg-surface-card border border-dashed border-line-strong px-4 py-6 text-center space-y-2.5">
          <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 border border-accent/25 text-accent text-base font-mono">
            ↗
          </div>
          <div className="space-y-1">
            <div className="text-xs font-semibold text-ink-primary">还没有代理请求记录</div>
            <p className="text-[11px] leading-relaxed text-ink-muted">
              将你的 AI 工具 Base URL 指向本地代理，即可实时统计 Token、缓存命中、推理耗时与费用。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenConnect}
            className="inline-flex items-center gap-1 rounded-lg bg-accent/15 border border-accent/35 px-3 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/25 transition-colors"
          >
            前往「接入」获取配置 →
          </button>
        </div>
      ) : (
        <>
          <StackedBarChart
            key={overviewRange}
            daily={overview?.daily ?? []}
            byProvider={overview?.byProvider ?? []}
            providerLabel={providerLabel}
            defaultMode={overviewRange === 'today' ? 'provider' : 'daily'}
          />

          {/* Breakdown: By Provider */}
          <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-ink-primary">按厂商</span>
              <span className="text-[10px] text-ink-muted">输入 / 输出 · 花费</span>
            </div>
            <div className="space-y-2">
              {providerRows.map((row) => {
                const tok = row.input + row.output;
                const pct = Math.max(4, Math.round((tok / maxProviderTokens) * 100));
                const inPct = tok > 0 ? Math.round((row.input / tok) * 100) : 50;
                return (
                  <div key={`${row.providerId}-${row.currency}`} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate font-medium text-ink-primary">
                          {providerLabel(row.providerId)}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] text-ink-muted">
                          {row.requests}次
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
                        <span className="text-ink-secondary">{formatTokens(tok)}</span>
                        <span className="text-cost font-medium min-w-[54px] text-right">
                          {formatMoney(row.cost, row.currency)}
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full flex rounded-full overflow-hidden"
                        style={{ width: `${pct}%` }}
                      >
                        <div className="h-full bg-token-input/85" style={{ width: `${inPct}%` }} />
                        <div className="h-full bg-token-output/85 flex-1" />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Breakdown: By Tool */}
          <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-ink-primary">按工具</span>
              <span className="text-[10px] text-ink-muted">请求数 · 花费</span>
            </div>
            <div className="space-y-2">
              {toolRows.map((row) => {
                const pct = Math.max(4, Math.round((row.requests / maxToolRequests) * 100));
                return (
                  <div key={`${row.tool}-${row.currency}`} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-ink-primary truncate">{row.tool}</span>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
                        <span className="text-token-output">{row.requests}次</span>
                        <span className="text-cost font-medium min-w-[54px] text-right">
                          {formatMoney(row.cost, row.currency)}
                        </span>
                      </div>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-token-output/75"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Official balance summary strip */}
      {visibleBalances.length > 0 && (
        <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-1.5">
          <div className="text-[11px] font-medium text-ink-primary">账户余额快照</div>
          <div className="grid grid-cols-2 gap-1.5">
            {visibleBalances.map((b) => {
              const meta = parseBalanceMeta(b.rawJson);
              const low = !meta.error && isLowBalance(b.balance, b.currency);
              return (
                <div
                  key={`${b.providerId}-${b.currency}`}
                  className="rounded-lg bg-surface-well border border-line-subtle px-2 py-1.5"
                >
                  <div className="text-[10px] text-ink-muted truncate">
                    {providerLabel(b.providerId)}
                  </div>
                  {meta.error ? (
                    <div className="text-[10px] text-status-error truncate" title={meta.error}>
                      查询失败
                    </div>
                  ) : (
                    <div
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        low ? 'text-status-error' : 'text-status-ok'
                      }`}
                    >
                      {formatMoney(b.balance, b.currency)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCell({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-lg bg-surface-card border border-line-subtle px-2 py-2 text-center">
      <div className="text-[9px] text-ink-muted whitespace-nowrap">{label}</div>
      <div className={`mt-0.5 font-mono text-[13px] font-semibold leading-tight tabular-nums ${tone}`}>
        {value}
      </div>
    </div>
  );
}
