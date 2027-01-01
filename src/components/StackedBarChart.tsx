import { useMemo, useState } from 'react';
import type { DailyBucket, ProviderBreakdown } from '../types';
import { formatMoney, formatShortDate, formatTokens } from '../utils/money';

type ChartMode = 'provider' | 'daily';
type MetricMode = 'tokens' | 'cost';

interface StackedBarChartProps {
  daily: DailyBucket[];
  byProvider: ProviderBreakdown[];
  providerLabel: (id: string) => string;
  defaultMode?: ChartMode;
}

interface BarSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

interface ChartBar {
  id: string;
  label: string;
  fullLabel: string;
  segments: BarSegment[];
  total: number;
  requests: number;
  cost: number;
  input: number;
  cachedInput: number;
  output: number;
  reasoning: number;
}

const CHART_W = 344;
const CHART_H = 148;
const PAD_LEFT = 40;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 24;
const INNER_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const INNER_H = CHART_H - PAD_TOP - PAD_BOTTOM;

export default function StackedBarChart({
  daily,
  byProvider,
  providerLabel,
  defaultMode = 'provider',
}: StackedBarChartProps) {
  const [mode, setMode] = useState<ChartMode>(defaultMode);
  const [metric, setMetric] = useState<MetricMode>('tokens');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Discover distinct currencies so we NEVER sum different currencies together.
  const currencies = useMemo(() => {
    const set = new Set<string>();
    for (const d of daily) set.add(d.currency);
    for (const p of byProvider) set.add(p.currency);
    return Array.from(set).sort();
  }, [daily, byProvider]);

  const [selectedCurrency, setSelectedCurrency] = useState<string>('');
  const activeCurrency = currencies.includes(selectedCurrency)
    ? selectedCurrency
    : currencies[0] ?? 'CNY';

  const effectiveMode: ChartMode =
    mode === 'daily' && daily.length === 0 ? 'provider' : mode;

  const bars: ChartBar[] = useMemo(() => {
    if (effectiveMode === 'provider') {
      const filtered = byProvider
        .filter((p) => (currencies.length <= 1 ? true : p.currency === activeCurrency))
        .slice()
        .sort((a, b) =>
          metric === 'cost'
            ? b.cost - a.cost || b.input + b.output - (a.input + a.output)
            : b.input + b.output - (a.input + a.output),
        )
        .slice(0, 7);

      const maxChars = filtered.length <= 4 ? 12 : filtered.length <= 5 ? 9 : 7;
      return filtered.map((p) => {
        const label = providerLabel(p.providerId);
        const cleanLabel = label.replace(/\s*\([^)]*\)\s*/g, '').trim();
        const shortLabel =
          cleanLabel.length > maxChars ? `${cleanLabel.slice(0, maxChars - 1)}…` : cleanLabel;
        const segments: BarSegment[] =
          metric === 'cost'
            ? [
                {
                  key: 'cost',
                  label: '费用',
                  value: p.cost,
                  color: '#FBBF24',
                },
              ]
            : [
                { key: 'input', label: '输入', value: p.input, color: '#38BDF8' },
                { key: 'output', label: '输出', value: p.output, color: '#A78BFA' },
              ];
        const total = segments.reduce((s, seg) => s + seg.value, 0);
        return {
          id: `${p.providerId}-${p.currency}`,
          label: shortLabel,
          fullLabel: label,
          segments,
          total,
          requests: p.requests,
          cost: p.cost,
          input: p.input,
          cachedInput: 0,
          output: p.output,
          reasoning: 0,
        };
      });
    }

    // Daily stacked chart (filtered strictly by activeCurrency)
    const filtered = daily
      .filter((d) => (currencies.length <= 1 ? true : d.currency === activeCurrency))
      .slice(-14);

    return filtered.map((d) => {
      const freshInput = Math.max(0, d.input - d.cachedInput - d.cacheWrite);
      const nonReasoningOutput = Math.max(0, d.output - d.reasoning);
      const segments: BarSegment[] =
        metric === 'cost'
          ? [{ key: 'cost', label: '费用', value: d.cost, color: '#FBBF24' }]
          : [
              { key: 'input', label: '输入', value: freshInput, color: '#38BDF8' },
              { key: 'cache', label: '缓存', value: d.cachedInput, color: '#34D399' },
              { key: 'output', label: '输出', value: nonReasoningOutput, color: '#A78BFA' },
              { key: 'reasoning', label: '推理', value: d.reasoning, color: '#FB923C' },
            ];
      const total = segments.reduce((s, seg) => s + seg.value, 0);
      return {
        id: `${d.date}-${d.currency}`,
        label: formatShortDate(d.date),
        fullLabel: d.date,
        segments,
        total,
        requests: d.requests,
        cost: d.cost,
        input: d.input,
        cachedInput: d.cachedInput,
        output: d.output,
        reasoning: d.reasoning,
      };
    });
  }, [effectiveMode, metric, byProvider, daily, currencies.length, activeCurrency, providerLabel]);

  const maxTotal = useMemo(() => {
    const m = Math.max(0, ...bars.map((b) => b.total));
    return m > 0 ? m * 1.12 : 1;
  }, [bars]);

  const formatAxis = (v: number) =>
    metric === 'cost' ? formatMoney(v, activeCurrency) : formatTokens(v);

  const ticks = [0, 0.5, 1];
  const barStep = bars.length > 0 ? INNER_W / bars.length : INNER_W;
  const barWidth = Math.max(10, Math.min(34, barStep * 0.62));
  const labelStride = bars.length > 8 ? Math.ceil(bars.length / 6) : 1;

  const hovered = hoveredIdx !== null ? bars[hoveredIdx] : null;

  return (
    <div className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-2 relative">
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg bg-surface-well border border-line-subtle p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => {
              setMode('provider');
              setHoveredIdx(null);
            }}
            className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
              effectiveMode === 'provider'
                ? 'bg-surface-elevated text-ink-primary shadow-sm'
                : 'text-ink-muted hover:text-ink-secondary'
            }`}
          >
            按厂商
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('daily');
              setHoveredIdx(null);
            }}
            className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
              effectiveMode === 'daily'
                ? 'bg-surface-elevated text-ink-primary shadow-sm'
                : 'text-ink-muted hover:text-ink-secondary'
            }`}
          >
            按日
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {currencies.length > 1 && (
            <div className="flex items-center gap-0.5 rounded-lg bg-surface-well border border-line-subtle p-0.5 text-[10px]">
              {currencies.map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => {
                    setSelectedCurrency(cur);
                    setHoveredIdx(null);
                  }}
                  className={`rounded px-1.5 py-0.5 font-mono transition-colors ${
                    activeCurrency === cur
                      ? 'bg-cost-soft text-cost'
                      : 'text-ink-muted hover:text-ink-secondary'
                  }`}
                >
                  {cur}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-0.5 rounded-lg bg-surface-well border border-line-subtle p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setMetric('tokens')}
              className={`rounded px-1.5 py-0.5 transition-colors ${
                metric === 'tokens'
                  ? 'bg-surface-elevated text-ink-primary'
                  : 'text-ink-muted hover:text-ink-secondary'
              }`}
            >
              Token
            </button>
            <button
              type="button"
              onClick={() => setMetric('cost')}
              className={`rounded px-1.5 py-0.5 transition-colors ${
                metric === 'cost'
                  ? 'bg-surface-elevated text-cost'
                  : 'text-ink-muted hover:text-ink-secondary'
              }`}
            >
              费用
            </button>
          </div>
        </div>
      </div>

      {/* SVG Canvas */}
      {bars.length === 0 ? (
        <div className="flex h-[132px] items-center justify-center text-[11px] text-ink-muted">
          当前筛选下暂无图表数据
        </div>
      ) : (
        <div className="relative" onMouseLeave={() => setHoveredIdx(null)}>
          <svg
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            className="w-full h-[148px] block overflow-visible"
            role="img"
            aria-label={effectiveMode === 'provider' ? '按厂商堆叠柱状图' : '按日堆叠柱状图'}
          >
            {/* Horizontal grid lines + Y axis labels */}
            {ticks.map((ratio) => {
              const y = PAD_TOP + INNER_H - ratio * INNER_H;
              const value = ratio * maxTotal;
              return (
                <g key={ratio}>
                  <line
                    x1={PAD_LEFT}
                    y1={y}
                    x2={CHART_W - PAD_RIGHT}
                    y2={y}
                    stroke="rgba(148,163,184,0.12)"
                    strokeWidth="1"
                    strokeDasharray={ratio === 0 ? undefined : '2 3'}
                  />
                  <text
                    x={PAD_LEFT - 5}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748B"
                    fontSize="9"
                    fontFamily="ui-monospace, Consolas, monospace"
                  >
                    {ratio === 0 ? '0' : formatAxis(value)}
                  </text>
                </g>
              );
            })}

            {/* Stacked bars */}
            {bars.map((bar, idx) => {
              const cx = PAD_LEFT + barStep * idx + barStep / 2;
              const x = cx - barWidth / 2;
              const isHovered = hoveredIdx === idx;
              let yCursor = PAD_TOP + INNER_H;

              const nonZeroSegs = bar.segments.filter((s) => s.value > 0);
              return (
                <g
                  key={bar.id}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  className="cursor-pointer"
                >
                  {/* Hover column highlight */}
                  <rect
                    x={PAD_LEFT + barStep * idx}
                    y={PAD_TOP}
                    width={barStep}
                    height={INNER_H}
                    fill={isHovered ? 'rgba(148,163,184,0.08)' : 'transparent'}
                    rx="4"
                  />

                  {nonZeroSegs.map((seg, sIdx) => {
                    const rawH = (seg.value / maxTotal) * INNER_H;
                    const segH = Math.max(1.5, rawH);
                    const y = Math.max(PAD_TOP, yCursor - segH);
                    const actualH = yCursor - y;
                    yCursor = y;
                    const isTop = sIdx === nonZeroSegs.length - 1;
                    return (
                      <rect
                        key={seg.key}
                        x={x}
                        y={y}
                        width={barWidth}
                        height={Math.max(1, actualH)}
                        rx={isTop ? 3 : 0}
                        fill={seg.color}
                        opacity={hoveredIdx === null || isHovered ? 0.92 : 0.45}
                        className="transition-opacity duration-150"
                      />
                    );
                  })}

                  {(idx % labelStride === 0 || idx === bars.length - 1) && (
                    <text
                      x={cx}
                      y={CHART_H - 6}
                      textAnchor="middle"
                      fill={isHovered ? '#F1F5F9' : '#94A3B8'}
                      fontSize="9"
                      fontFamily={effectiveMode === 'daily' ? 'ui-monospace, Consolas, monospace' : 'inherit'}
                    >
                      {bar.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Interactive Tooltip */}
          {hovered && hoveredIdx !== null && (
            <div
              className="pointer-events-none absolute top-1 z-20 min-w-[144px] rounded-lg border border-line-strong bg-surface-base/95 px-2.5 py-2 text-[10px] shadow-tooltip backdrop-blur-md"
              style={{
                left:
                  hoveredIdx >= bars.length / 2
                    ? '8px'
                    : undefined,
                right:
                  hoveredIdx < bars.length / 2
                    ? '8px'
                    : undefined,
              }}
            >
              <div className="mb-1 flex items-center justify-between gap-2 font-medium text-ink-primary">
                <span className="truncate">{hovered.fullLabel}</span>
                <span className="shrink-0 font-mono text-ink-muted tabular-nums">
                  {hovered.requests}次
                </span>
              </div>
              <div className="space-y-0.5 font-mono tabular-nums">
                <div className="flex justify-between gap-3">
                  <span className="text-ink-muted font-sans">费用</span>
                  <span className="text-cost font-semibold">
                    {formatMoney(hovered.cost, activeCurrency)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-token-input font-sans">输入</span>
                  <span className="text-ink-primary">{formatTokens(hovered.input)}</span>
                </div>
                {hovered.cachedInput > 0 && (
                  <div className="flex justify-between gap-3">
                    <span className="text-token-cache font-sans">缓存</span>
                    <span className="text-ink-primary">{formatTokens(hovered.cachedInput)}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-token-output font-sans">输出</span>
                  <span className="text-ink-primary">{formatTokens(hovered.output)}</span>
                </div>
                {hovered.reasoning > 0 && (
                  <div className="flex justify-between gap-3">
                    <span className="text-token-reasoning font-sans">推理</span>
                    <span className="text-ink-primary">{formatTokens(hovered.reasoning)}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[10px] text-ink-muted">
        {metric === 'cost' ? (
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-cost" />
            花费 ({activeCurrency})
          </span>
        ) : (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-token-input" />
              输入
            </span>
            {effectiveMode === 'daily' && (
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-token-cache" />
                缓存
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-token-output" />
              输出
            </span>
            {effectiveMode === 'daily' && (
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-token-reasoning" />
                推理
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}
