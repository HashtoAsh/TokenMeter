import { useState } from 'react';
import { useStore } from '../../stores/useStore';
import {
  formatMoney,
  formatRelativeTime,
  isLowBalance,
  parseBalanceMeta,
} from '../../utils/money';
import type { ToastKind } from '../ToastBanner';

interface BalanceKeysSectionProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

const SUPPORTED_BALANCE_ADAPTERS = new Set([
  'deepseek',
  'kimi',
  'siliconflow',
  'openrouter',
]);

function isSupportedAdapter(adapter?: string): boolean {
  if (!adapter) return false;
  return SUPPORTED_BALANCE_ADAPTERS.has(adapter.trim().toLowerCase());
}

export default function BalanceKeysSection({ onToast }: BalanceKeysSectionProps) {
  const {
    config,
    balances,
    setBalanceKey,
    clearBalanceKey,
    refreshBalances,
  } = useStore();
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleSaveKey = async (providerId: string, name: string) => {
    const key = (draftKeys[providerId] ?? '').trim();
    if (!key) {
      onToast('请输入 API Key', 'error');
      return;
    }
    setBusyId(providerId);
    try {
      await setBalanceKey(providerId, key);
      setDraftKeys((prev) => ({ ...prev, [providerId]: '' }));
      onToast(`已将 ${name} Key 存入 Windows 凭据管理器`, 'ok');
    } catch {
      onToast(`保存 ${name} Key 失败`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleClearKey = async (providerId: string, name: string) => {
    setBusyId(providerId);
    try {
      await clearBalanceKey(providerId);
      onToast(`已清除 ${name} 凭据`, 'info');
    } catch {
      onToast(`清除 ${name} 凭据失败`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await refreshBalances();
      onToast('已刷新余额快照', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(msg ? `部分余额刷新失败` : '刷新余额失败', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-ink-muted leading-snug">
          仅用于查询官方余额，安全存入 Windows 凭据管理器，不落盘。
        </span>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => {
            void handleRefreshAll();
          }}
          className="shrink-0 rounded-lg border border-accent/35 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-50 transition-colors"
        >
          {refreshing ? '刷新中…' : '立即刷新余额'}
        </button>
      </div>

      {config.providers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-card p-5 text-center text-[11px] text-ink-muted">
          请先在「厂商」中添加供应商
        </div>
      ) : (
        <div className="space-y-1.5">
          {config.providers.map((p) => {
            const snapshot = balances.find((b) => b.providerId === p.id);
            const meta = snapshot ? parseBalanceMeta(snapshot.rawJson) : null;
            const supported = isSupportedAdapter(p.balanceAdapter);
            const low =
              snapshot && !meta?.error && isLowBalance(snapshot.balance, snapshot.currency);

            return (
              <div
                key={p.id}
                className="rounded-xl bg-surface-card border border-line-subtle p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-xs font-medium text-ink-primary">
                      {p.name}
                    </span>
                    {supported && (
                      <span className="shrink-0 rounded bg-surface-well px-1 py-px font-mono text-[9px] text-ink-muted">
                        {p.balanceAdapter}
                      </span>
                    )}
                  </div>
                  {snapshot && supported && (
                    <div className="text-right shrink-0">
                      {meta?.error ? (
                        <span className="text-[10px] text-status-error">查询异常</span>
                      ) : (
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            low ? 'text-status-error' : 'text-status-ok'
                          }`}
                        >
                          {formatMoney(snapshot.balance, snapshot.currency)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {!supported ? (
                  <div className="text-[10px] text-ink-muted">该厂商未提供余额接口</div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="password"
                        autoComplete="off"
                        value={draftKeys[p.id] ?? ''}
                        onChange={(e) =>
                          setDraftKeys((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder="输入只读查询用 API Key"
                        className="flex-1 min-w-0 rounded-lg border border-line bg-surface-well px-2 py-1 text-[11px] font-mono text-ink-primary focus:border-accent/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => {
                          void handleSaveKey(p.id, p.name);
                        }}
                        className="shrink-0 rounded-lg border border-accent/35 bg-accent/15 px-2 py-1 text-[10px] font-medium text-accent hover:bg-accent/25 disabled:opacity-50"
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => {
                          void handleClearKey(p.id, p.name);
                        }}
                        className="shrink-0 rounded-lg border border-line bg-surface-well px-2 py-1 text-[10px] text-ink-muted hover:text-status-error hover:border-status-error/30 disabled:opacity-50"
                      >
                        清除
                      </button>
                    </div>

                    {snapshot && (
                      <div className="flex items-center justify-between gap-2 text-[9px] text-ink-muted">
                        <span className="tabular-nums">
                          更新：{formatRelativeTime(snapshot.ts)}
                        </span>
                        {meta?.error && (
                          <span className="truncate text-status-error" title={meta.error}>
                            {meta.error}
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
