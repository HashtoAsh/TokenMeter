import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import type { DockSide } from '../types';
import { formatCompactMoney } from '../utils/money';
import { deriveAppStatus, StatusDot } from './StatusDot';

interface FloatingBarProps {
  edge: DockSide;
}

export default function FloatingBar({ edge }: FloatingBarProps) {
  const { config, overview, proxyStatus, balances } = useStore();
  const dragProps = useWindowDrag();

  const status = deriveAppStatus(proxyStatus, config, overview);

  // Primary currency follows budget currency if that currency has spend, else first total, else budget currency.
  const budgetCurrency = (config.budget?.currency || 'CNY').toUpperCase();
  const totals = overview?.totalsByCurrency ?? [];
  const primaryTotal =
    totals.find((t) => t.currency.toUpperCase() === budgetCurrency) ?? totals[0];
  const displayCurrency = primaryTotal?.currency ?? budgetCurrency;
  const displayCost = primaryTotal?.cost ?? 0;
  const hasMultipleCurrencies = totals.length > 1;

  // Progress bar: prefer daily budget utilization; fall back to balance presence fill.
  const fillRatio =
    status.budgetRatio !== null
      ? Math.min(1, Math.max(0.06, status.budgetRatio))
      : primaryTotal && primaryTotal.cost > 0
        ? 0.35
        : balances.length > 0
          ? 0.2
          : 0;

  const isRight = edge === 'right';
  const roundedSide = isRight
    ? 'rounded-l-xl border-r-0'
    : 'rounded-r-xl border-l-0';

  const textTone =
    status.tone === 'error'
      ? 'text-status-error'
      : status.tone === 'warn'
        ? 'text-status-warn'
        : primaryTotal && primaryTotal.cost > 0
          ? 'text-cost'
          : 'text-ink-muted';

  return (
    <div
      onPointerDown={dragProps}
      className="relative h-screen w-full bg-transparent cursor-move select-none"
      title={`TokenMeter · ${status.label} · 今日 ${formatCompactMoney(displayCost, displayCurrency)}`}
    >
      <div
        className={`
          absolute top-0 h-full w-[22px] ${roundedSide}
          border border-line-strong/70 shadow-pill
          bg-surface-base/95 backdrop-blur-md
          hover:bg-surface-card transition-colors
          flex flex-col items-center justify-between py-2.5 overflow-hidden
          ${isRight ? 'right-0' : 'left-0'}
        `}
      >
        {/* Thin inner edge progress bar (budget / activity) */}
        <div
          className={`absolute top-1.5 bottom-1.5 w-[2px] rounded-full bg-white/[0.06] overflow-hidden ${
            isRight ? 'left-0' : 'right-0'
          }`}
        >
          {fillRatio > 0 && (
            <div
              className={`absolute bottom-0 left-0 right-0 rounded-full transition-all duration-300 ${status.barColor}`}
              style={{ height: `${Math.round(fillRatio * 100)}%` }}
            />
          )}
        </div>

        {/* Real status dot */}
        <div className="relative z-10 flex flex-col items-center gap-1">
          <StatusDot tone={status.tone} size="sm" title={status.label} />
        </div>

        {/* Vertical primary-currency spend */}
        <div
          className={`relative z-10 vertical-metric font-mono text-[10px] font-semibold tracking-tight leading-none tabular-nums whitespace-nowrap ${textTone}`}
        >
          {formatCompactMoney(displayCost, displayCurrency)}
        </div>

        {/* Multi-currency / error micro-indicator at bottom */}
        <div className="relative z-10 h-3 flex items-center justify-center">
          {status.tone === 'error' ? (
            <span className="text-[9px] font-bold leading-none text-status-error">!</span>
          ) : hasMultipleCurrencies ? (
            <span
              className="text-[9px] font-mono leading-none text-ink-secondary"
              title={`共 ${totals.length} 种币种`}
            >
              +{totals.length - 1}
            </span>
          ) : (
            <span className="h-1 w-1 rounded-full bg-line-strong/80" />
          )}
        </div>
      </div>
    </div>
  );
}
