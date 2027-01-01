import { useCallback, useRef, useState } from 'react';
import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import { ProxyStatusBadge } from './StatusDot';
import { ErrorBanner, ToastPill, type ToastKind, type ToastMessage } from './ToastBanner';
import OverviewTab from './OverviewTab';
import RequestsTab from './RequestsTab';
import ConnectTab from './ConnectTab';
import SettingsTab, { type SettingsSection } from './SettingsTab';

type TabId = 'overview' | 'requests' | 'connect' | 'settings';

const TABS: { id: TabId; label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'requests', label: '请求流水' },
  { id: 'connect', label: '接入' },
  { id: 'settings', label: '设置' },
];

export default function DetailPanel() {
  const { config, proxyStatus, error, clearError, setEdgeState, dockSide } = useStore();
  const dragProps = useWindowDrag();

  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('providers');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, kind: ToastKind = 'info') => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), kind, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const animClass = dockSide === 'left' ? 'animate-slide-in-left' : 'animate-slide-in-right';

  return (
    <div
      onPointerDown={dragProps}
      className={`relative h-screen w-full glass-panel rounded-xl shadow-overlay text-ink-primary flex flex-col overflow-hidden ${animClass}`}
    >
      {/* Top Drag Header */}
      <header className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2 cursor-move shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent/15 border border-accent/30 text-[10px] font-bold text-accent">
            T
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-ink-primary">
            TokenMeter
          </span>
          <ProxyStatusBadge proxyStatus={proxyStatus} enabled={config.proxy.enabled} compact />
        </div>

        <button
          type="button"
          onClick={() => setEdgeState('docked')}
          className="shrink-0 rounded-md border border-line bg-surface-well px-2 py-1 text-[10px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink-primary transition-colors"
          title="收起至屏幕边缘"
        >
          收起
        </button>
      </header>

      {/* Primary 4-tab bar */}
      <nav
        role="tablist"
        className="grid grid-cols-4 gap-1 px-3 pb-2 border-b border-line-subtle shrink-0"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors ${
                active
                  ? 'bg-accent/15 text-accent border border-accent/30'
                  : 'text-ink-muted border border-transparent hover:bg-surface-hover/70 hover:text-ink-secondary'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Transient toast notification */}
      <ToastPill toast={toast} />

      {/* Global inline error banner */}
      <ErrorBanner message={error} onDismiss={clearError} />

      {/* Independently scrolling tab body */}
      <main className="tm-scroll flex-1 min-h-0 overflow-y-auto px-3 pt-2.5">
        {activeTab === 'overview' && (
          <OverviewTab onOpenConnect={() => setActiveTab('connect')} />
        )}
        {activeTab === 'requests' && <RequestsTab onToast={showToast} />}
        {activeTab === 'connect' && (
          <ConnectTab
            onToast={showToast}
            onOpenProviders={() => {
              setSettingsSection('providers');
              setActiveTab('settings');
            }}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsTab
            section={settingsSection}
            onSectionChange={setSettingsSection}
            onToast={showToast}
          />
        )}
      </main>
    </div>
  );
}
