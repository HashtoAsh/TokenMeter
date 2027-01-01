import type { PricingRule, RequestRecord } from '../types';

export const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  HKD: 'HK$',
};

export function currencySymbol(currency?: string): string {
  if (!currency) return '¥';
  const upper = currency.trim().toUpperCase();
  return CURRENCY_SYMBOLS[upper] ?? `${upper} `;
}

/**
 * Format money with magnitude-aware precision (2–4 significant decimals).
 * Examples:
 *   0        -> $0.00
 *   0.00042  -> $0.0004
 *   0.00123  -> $0.0012
 *   0.1234   -> $0.123
 *   12.345   -> $12.35
 *   1234.5   -> $1,234.50
 */
export function formatMoney(cost: number, currency?: string): string {
  const sym = currencySymbol(currency);
  const n = Number.isFinite(cost) ? cost : 0;
  if (n === 0) return `${sym}0.00`;

  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);

  let formatted: string;
  if (abs >= 1000) {
    formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  } else if (abs >= 1) {
    formatted = abs.toFixed(2);
  } else if (abs >= 0.1) {
    formatted = trimTrailingZeros(abs.toFixed(3), 2);
  } else if (abs >= 0.0001) {
    formatted = trimTrailingZeros(abs.toFixed(4), 2);
  } else {
    return `${sign}<${sym}0.0001`;
  }

  return `${sign}${sym}${formatted}`;
}

function trimTrailingZeros(value: string, minDecimals: number): string {
  const [intPart, decPart = ''] = value.split('.');
  let trimmed = decPart;
  while (trimmed.length > minDecimals && trimmed.endsWith('0')) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.length > 0 ? `${intPart}.${trimmed}` : intPart;
}

/** Compact money string for the 22px docked vertical pill */
export function formatCompactMoney(cost: number, currency?: string): string {
  const sym = currencySymbol(currency);
  const n = Number.isFinite(cost) ? Math.max(0, cost) : 0;
  if (n === 0) return `${sym}0`;
  if (n >= 10000) return `${sym}${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `${sym}${(n / 1000).toFixed(1)}k`;
  if (n >= 100) return `${sym}${n.toFixed(0)}`;
  if (n >= 10) return `${sym}${n.toFixed(1)}`;
  if (n >= 1) return `${sym}${n.toFixed(2)}`;
  if (n >= 0.01) return `${sym}${n.toFixed(2)}`;
  if (n >= 0.001) return `${sym}${n.toFixed(3)}`;
  return `${sym}<0.001`;
}

/** Format token count compactly (e.g. 842, 1.2K, 3.45M) */
export function formatTokens(tokens: number): string {
  const n = Number.isFinite(tokens) ? Math.max(0, Math.round(tokens)) : 0;
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m >= 10 ? m.toFixed(1) : m.toFixed(2)}M`;
  }
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? k.toFixed(0) : k.toFixed(1)}K`;
  }
  return n.toLocaleString('en-US');
}

/** Exact integer with thousands separator */
export function formatExactInt(n: number): string {
  return (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0).toLocaleString('en-US');
}

/** Format percentage like 64.2% or — when denominator is 0 */
export function formatPercent(part: number, total: number): string {
  if (!total || total <= 0) return '—';
  const pct = (part / total) * 100;
  if (pct >= 99.95) return '100%';
  if (pct === 0) return '0%';
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(1)}%`;
}

/** Format latency in ms / s */
export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms >= 10000) return `${(ms / 1000).toFixed(0)}s`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

/** Convert Unix seconds (or ms if already >= 1e12) into milliseconds */
export function toUnixMs(ts: number): number {
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  return ts < 1e12 ? ts * 1000 : ts;
}

/** Relative time string in Simplified Chinese */
export function formatRelativeTime(ts?: number, nowMs: number = Date.now()): string {
  if (!ts) return '尚无请求';
  const diffSec = Math.max(0, Math.floor((nowMs - toUnixMs(ts)) / 1000));
  if (diffSec < 5) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} 天前`;
}

/** Local HH:MM:SS time string */
export function formatClockTime(ts: number): string {
  const ms = toUnixMs(ts);
  if (!ms) return '—';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Short date label (MM-DD) from YYYY-MM-DD */
export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length === 3) return `${parts[1]}-${parts[2]}`;
  return dateStr;
}

/**
 * Determine whether a request record should display as "未定价".
 * Backend records `cost: 0` when no priced rule matches; we also confirm
 * against loaded pricing rules when tokens > 0 and cost === 0.
 */
export function isRecordUnpriced(rec: RequestRecord, rules: PricingRule[]): boolean {
  if (rec.cost > 0) return false;
  const totalTokens = rec.input + rec.output;
  if (totalTokens <= 0) return false;
  if (!rules || rules.length === 0) return true;
  const matched = matchPricingRule(rules, rec.providerId, rec.model);
  if (!matched) return true;
  return matched.input === null || matched.output === null;
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchPricingRule(
  rules: PricingRule[],
  providerId: string,
  model: string,
): PricingRule | null {
  const target = model.trim();
  const prov = providerId.trim().toLowerCase();

  let best: PricingRule | null = null;
  let bestScore: [number, number, number, number] = [-1, -1, -1, -1];

  for (const rule of rules) {
    if (rule.provider && rule.provider.trim().toLowerCase() !== prov) continue;
    if (!globToRegex(rule.pattern).test(target)) continue;

    const providerMatch = rule.provider ? 1 : 0;
    const hasWildcard = /[*?]/.test(rule.pattern);
    const exactMatch = hasWildcard ? 0 : 1;
    const literalChars = rule.pattern.replace(/[*?]/g, '').length;
    const fewerWildcards = -((rule.pattern.match(/[*?]/g) ?? []).length);
    const score: [number, number, number, number] = [
      providerMatch,
      exactMatch,
      literalChars,
      fewerWildcards,
    ];

    if (
      score[0] > bestScore[0] ||
      (score[0] === bestScore[0] && score[1] > bestScore[1]) ||
      (score[0] === bestScore[0] && score[1] === bestScore[1] && score[2] > bestScore[2]) ||
      (score[0] === bestScore[0] &&
        score[1] === bestScore[1] &&
        score[2] === bestScore[2] &&
        score[3] > bestScore[3])
    ) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}

/** Balance low-water threshold heuristic per currency */
export function isLowBalance(balance: number, currency: string): boolean {
  const c = currency.trim().toUpperCase();
  if (c === 'USD' || c === 'EUR' || c === 'GBP') return balance < 2;
  if (c === 'CNY' || c === 'HKD') return balance < 10;
  return balance < 5;
}

/** Safely extract optional balance error note from BalanceSnapshot.rawJson */
export function parseBalanceMeta(rawJson: string): {
  error?: string;
  unsupported?: boolean;
  isAvailable?: boolean;
  source?: string;
} {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const err = typeof parsed.error === 'string' ? parsed.error : undefined;
    const unsupported = parsed.unsupported === true;
    const isAvailable =
      typeof parsed.is_available === 'boolean' ? parsed.is_available : undefined;
    return { error: err, unsupported, isAvailable };
  } catch {
    return {};
  }
}
