import type { AppConfig, Overview, ProxyStatus } from '../types';
import { toUnixMs } from '../utils/money';

export type HealthTone = 'ok' | 'active' | 'warn' | 'error' | 'idle';

export interface DerivedStatus {
  tone: HealthTone;
  label: string;
  barColor: string;
  dotColor: string;
  budgetRatio: number | null; // 0..1+ if budget configured and matching currency exists
  overBudget: boolean;
}

const RECENT_ACTIVITY_MS = 5 * 60 * 1000;

/**
 * Derive honest, real-time status from proxy state, budget, and recent traffic.
 * Never fakes an always-on green indicator when stopped, errored, or idle.
 */
export function deriveAppStatus(
  proxyStatus: ProxyStatus,
  config: AppConfig,
  overview: Overview | null,
  nowMs: number = Date.now(),
): DerivedStatus {
  const budgetDaily = config.budget?.daily;
  const budgetCurrency = (config.budget?.currency || 'CNY').toUpperCase();
  const budgetTotal =
    budgetDaily && budgetDaily > 0
      ? overview?.totalsByCurrency.find((t) => t.currency.toUpperCase() === budgetCurrency)
      : undefined;
  const budgetRatio =
    budgetDaily && budgetDaily > 0 ? (budgetTotal ? budgetTotal.cost / budgetDaily : 0) : null;
  const overBudget = budgetRatio !== null && budgetRatio >= 1;
  const nearBudget = budgetRatio !== null && budgetRatio >= 0.8 && budgetRatio < 1;

  if (proxyStatus.error) {
    return {
      tone: 'error',
      label: '代理异常',
      dotColor: 'bg-status-error',
      barColor: 'bg-status-error',
      budgetRatio,
      overBudget,
    };
  }

  if (!config.proxy.enabled || !proxyStatus.running) {
    return {
      tone: config.proxy.enabled ? 'error' : 'idle',
      label: config.proxy.enabled ? '代理未运行' : '代理已禁用',
      dotColor: config.proxy.enabled ? 'bg-status-error' : 'bg-status-idle',
      barColor: config.proxy.enabled ? 'bg-status-error/70' : 'bg-status-idle/60',
      budgetRatio,
      overBudget,
    };
  }

  if (overBudget) {
    return {
      tone: 'error',
      label: '已超日预算',
      dotColor: 'bg-status-error',
      barColor: 'bg-status-error',
      budgetRatio,
      overBudget,
    };
  }

  if (nearBudget) {
    return {
      tone: 'warn',
      label: '接近预算上限',
      dotColor: 'bg-status-warn',
      barColor: 'bg-status-warn',
      budgetRatio,
      overBudget,
    };
  }

  const lastTs = overview?.lastRequestTs;
  const recentlyActive = lastTs ? nowMs - toUnixMs(lastTs) <= RECENT_ACTIVITY_MS : false;

  if (recentlyActive) {
    return {
      tone: 'active',
      label: '运行中 · 活跃',
      dotColor: 'bg-accent',
      barColor: 'bg-accent',
      budgetRatio,
      overBudget,
    };
  }

  if (overview && overview.totalRequests > 0) {
    return {
      tone: 'ok',
      label: '运行中',
      dotColor: 'bg-status-ok',
      barColor: 'bg-status-ok/80',
      budgetRatio,
      overBudget,
    };
  }

  return {
    tone: 'idle',
    label: '运行中 · 空闲',
    dotColor: 'bg-status-idle',
    barColor: 'bg-status-idle/60',
    budgetRatio,
    overBudget,
  };
}

interface StatusDotProps {
  tone: HealthTone;
  size?: 'sm' | 'md';
  title?: string;
}

export function StatusDot({ tone, size = 'sm', title }: StatusDotProps) {
  const dim = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';
  const color =
    tone === 'error'
      ? 'bg-status-error shadow-[0_0_6px_rgba(248,113,113,0.65)]'
      : tone === 'warn'
        ? 'bg-status-warn shadow-[0_0_6px_rgba(251,191,36,0.6)]'
        : tone === 'active'
          ? 'bg-accent shadow-[0_0_6px_rgba(56,189,248,0.65)]'
          : tone === 'ok'
            ? 'bg-status-ok'
            : 'bg-status-idle';

  return <span title={title} className={`inline-block shrink-0 rounded-full ${dim} ${color}`} />;
}

interface ProxyStatusBadgeProps {
  proxyStatus: ProxyStatus;
  enabled: boolean;
  compact?: boolean;
}

export function ProxyStatusBadge({ proxyStatus, enabled, compact = false }: ProxyStatusBadgeProps) {
  let tone: HealthTone = 'idle';
  let text = `:${proxyStatus.port}`;

  if (proxyStatus.error) {
    tone = 'error';
    text = compact ? '异常' : `异常 · :${proxyStatus.port}`;
  } else if (!enabled) {
    tone = 'idle';
    text = compact ? '已禁用' : '已禁用';
  } else if (!proxyStatus.running) {
    tone = 'error';
    text = compact ? '已停止' : `已停止 · :${proxyStatus.port}`;
  } else {
    tone = 'ok';
    text = compact ? `:${proxyStatus.port}` : `127.0.0.1:${proxyStatus.port}`;
  }

  const pillClass =
    tone === 'error'
      ? 'bg-status-error/10 text-status-error border-status-error/25'
      : tone === 'ok'
        ? 'bg-status-ok/10 text-status-ok border-status-ok/25'
        : 'bg-surface-hover/70 text-ink-muted border-line';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium font-mono tabular-nums whitespace-nowrap ${pillClass}`}
      title={proxyStatus.error || (proxyStatus.running ? '本地代理正常运行' : '本地代理未运行')}
    >
      <StatusDot tone={tone} size="sm" />
      {text}
    </span>
  );
}
