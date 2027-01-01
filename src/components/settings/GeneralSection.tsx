import { useEffect, useState } from 'react';
import { useStore } from '../../stores/useStore';
import type { ToastKind } from '../ToastBanner';

interface GeneralSectionProps {
  onToast: (text: string, kind?: ToastKind) => void;
}

export default function GeneralSection({ onToast }: GeneralSectionProps) {
  const { config, saveConfig, autostart, setAutostart, restartProxy, loading } = useStore();

  const [proxyEnabled, setProxyEnabled] = useState(config.proxy.enabled);
  const [proxyPort, setProxyPort] = useState(String(config.proxy.port));
  const [budgetDaily, setBudgetDaily] = useState(
    config.budget.daily !== undefined ? String(config.budget.daily) : '',
  );
  const [budgetCurrency, setBudgetCurrency] = useState(config.budget.currency || 'CNY');
  const [retentionDays, setRetentionDays] = useState(String(config.retentionDays));
  const [balanceMinutes, setBalanceMinutes] = useState(String(config.balanceRefreshMinutes));

  useEffect(() => {
    setProxyEnabled(config.proxy.enabled);
    setProxyPort(String(config.proxy.port));
    setBudgetDaily(config.budget.daily !== undefined ? String(config.budget.daily) : '');
    setBudgetCurrency(config.budget.currency || 'CNY');
    setRetentionDays(String(config.retentionDays));
    setBalanceMinutes(String(config.balanceRefreshMinutes));
  }, [config]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const portNum = Math.round(Number(proxyPort));
    if (!Number.isFinite(portNum) || portNum < 1024 || portNum > 65535) {
      onToast('代理端口需在 1024–65535 之间', 'error');
      return;
    }

    const budgetNum = budgetDaily.trim() ? Number(budgetDaily) : undefined;
    if (budgetNum !== undefined && (!Number.isFinite(budgetNum) || budgetNum <= 0)) {
      onToast('日预算必须为大于 0 的数字', 'error');
      return;
    }

    const retNum = Math.max(1, Math.min(3650, Math.round(Number(retentionDays) || 90)));
    const balNum = Math.max(1, Math.min(1440, Math.round(Number(balanceMinutes) || 15)));

    const proxyChanged =
      proxyEnabled !== config.proxy.enabled || portNum !== config.proxy.port;

    try {
      await saveConfig({
        ...config,
        proxy: {
          port: portNum,
          enabled: proxyEnabled,
        },
        budget: {
          daily: budgetNum,
          currency: budgetCurrency,
        },
        retentionDays: retNum,
        balanceRefreshMinutes: balNum,
      });

      if (proxyChanged) {
        await restartProxy().catch(() => undefined);
        onToast('设置已保存并已应用代理配置', 'ok');
      } else {
        onToast('设置已保存', 'ok');
      }
    } catch {
      onToast('保存设置失败', 'error');
    }
  };

  const handleToggleAutostart = async () => {
    try {
      await setAutostart(!autostart);
      onToast(!autostart ? '已开启开机自启' : '已关闭开机自启', 'ok');
    } catch {
      onToast('切换开机自启失败', 'error');
    }
  };

  return (
    <form
      onSubmit={(e) => {
        void handleSave(e);
      }}
      className="space-y-2.5"
    >
      {/* Proxy settings */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-3 space-y-2.5">
        <div className="text-[11px] font-medium text-ink-primary">本地代理</div>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <div>
            <div className="text-[11px] text-ink-secondary">启用本地代理网关</div>
            <div className="text-[9px] text-ink-muted">仅监听 127.0.0.1 回环地址</div>
          </div>
          <ToggleSwitch checked={proxyEnabled} onChange={setProxyEnabled} />
        </label>

        <label className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-ink-secondary">监听端口</span>
          <input
            type="number"
            min="1024"
            max="65535"
            value={proxyPort}
            onChange={(e) => setProxyPort(e.target.value)}
            className="w-24 rounded-lg border border-line bg-surface-well px-2 py-1 text-right font-mono text-[11px] tabular-nums text-ink-primary focus:border-accent/60 focus:outline-none"
          />
        </label>
      </div>

      {/* Budget */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-3 space-y-2">
        <div className="text-[11px] font-medium text-ink-primary">日预算提醒</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">每日上限（留空关闭）</span>
            <input
              type="number"
              step="any"
              min="0"
              value={budgetDaily}
              onChange={(e) => setBudgetDaily(e.target.value)}
              placeholder="例如 20"
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1 font-mono text-[11px] tabular-nums text-ink-primary focus:border-accent/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-ink-muted">预算币种（主币种）</span>
            <select
              value={budgetCurrency}
              onChange={(e) => setBudgetCurrency(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface-well px-2 py-1 font-mono text-[11px] text-ink-primary focus:border-accent/60 focus:outline-none"
            >
              <option value="CNY">CNY (¥)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="HKD">HKD (HK$)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Retention & Balance polling */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-3 space-y-2">
        <div className="text-[11px] font-medium text-ink-primary">存储与刷新</div>
        <label className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-ink-secondary">记录保留天数</span>
          <input
            type="number"
            min="1"
            max="3650"
            value={retentionDays}
            onChange={(e) => setRetentionDays(e.target.value)}
            className="w-24 rounded-lg border border-line bg-surface-well px-2 py-1 text-right font-mono text-[11px] tabular-nums text-ink-primary focus:border-accent/60 focus:outline-none"
          />
        </label>
        <label className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-ink-secondary">余额自动刷新（分钟）</span>
          <input
            type="number"
            min="1"
            max="1440"
            value={balanceMinutes}
            onChange={(e) => setBalanceMinutes(e.target.value)}
            className="w-24 rounded-lg border border-line bg-surface-well px-2 py-1 text-right font-mono text-[11px] tabular-nums text-ink-primary focus:border-accent/60 focus:outline-none"
          />
        </label>
      </div>

      {/* System */}
      <div className="rounded-xl bg-surface-card border border-line-subtle p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] text-ink-primary">开机自启</div>
            <div className="text-[9px] text-ink-muted">登录 Windows 时自动启动 TokenMeter</div>
          </div>
          <ToggleSwitch
            checked={autostart}
            onChange={() => {
              void handleToggleAutostart();
            }}
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-xl border border-accent/40 bg-accent/20 py-2 text-xs font-medium text-accent hover:bg-accent/30 disabled:opacity-50 transition-colors"
      >
        {loading ? '保存中…' : '保存通用设置'}
      </button>
    </form>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
        checked
          ? 'border-accent/50 bg-accent/30'
          : 'border-line bg-surface-well'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-4 bg-accent' : 'translate-x-0.5 bg-ink-muted'
        }`}
      />
    </button>
  );
}
