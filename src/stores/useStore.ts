import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  EVENTS,
  type AppConfig,
  type BalanceSnapshot,
  type BalancesUpdatedEvent,
  type DockSide,
  type EdgeState,
  type ListRequestsParams,
  type Overview,
  type OverviewRange,
  type PricingTable,
  type ProviderConfig,
  type ProviderPreset,
  type ProxyStatus,
  type ProxyStatusEvent,
  type RequestRecordedEvent,
  type RequestRecord,
} from '../types';

const DEFAULT_CONFIG: AppConfig = {
  version: 2,
  proxy: { port: 17321, enabled: true },
  providers: [],
  budget: { currency: 'CNY' },
  retentionDays: 90,
  balanceRefreshMinutes: 15,
};

const DEFAULT_PROXY_STATUS: ProxyStatus = {
  running: false,
  port: 17321,
};

const toErrorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

interface AppState {
  // Window / overlay UI state
  edgeState: EdgeState;
  dockSide: DockSide;
  dragging: boolean;

  // v2 data state
  config: AppConfig;
  presets: ProviderPreset[];
  overview: Overview | null;
  overviewRange: OverviewRange;
  requests: RequestRecord[];
  balances: BalanceSnapshot[];
  proxyStatus: ProxyStatus;
  pricing: PricingTable;
  autostart: boolean;

  // Async feedback
  loading: boolean;
  error: string | null;

  // Window actions
  setEdgeState: (state: EdgeState) => void;
  setDockSide: (side: DockSide) => void;
  setDragging: (dragging: boolean) => void;
  clearError: () => void;

  // Contract command actions
  fetchConfig: () => Promise<void>;
  saveConfig: (config: AppConfig) => Promise<void>;
  fetchPresets: () => Promise<void>;
  upsertProvider: (provider: ProviderConfig) => Promise<void>;
  deleteProvider: (id: string) => Promise<void>;

  setOverviewRange: (range: OverviewRange) => void;
  fetchOverview: (range?: OverviewRange) => Promise<void>;
  fetchRequests: (params?: ListRequestsParams) => Promise<void>;

  fetchProxyStatus: () => Promise<void>;
  restartProxy: () => Promise<void>;

  fetchBalances: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  setBalanceKey: (providerId: string, key: string) => Promise<void>;
  clearBalanceKey: (providerId: string) => Promise<void>;

  fetchPricing: () => Promise<void>;
  savePricing: (pricing: PricingTable) => Promise<void>;

  exportCsv: (range: OverviewRange) => Promise<string>;

  fetchAutostart: () => Promise<void>;
  setAutostart: (enabled: boolean) => Promise<void>;

  // Live event subscriptions
  subscribeEvents: () => () => void;
}

export const useStore = create<AppState>((set, get) => ({
  edgeState: 'docked',
  dockSide: 'right',
  dragging: false,

  config: DEFAULT_CONFIG,
  presets: [],
  overview: null,
  overviewRange: 'today',
  requests: [],
  balances: [],
  proxyStatus: DEFAULT_PROXY_STATUS,
  pricing: { updatedAt: '', rules: [] },
  autostart: false,

  loading: false,
  error: null,

  setEdgeState: (edgeState) => set({ edgeState }),
  setDockSide: (dockSide) => set({ dockSide }),
  setDragging: (dragging) => set({ dragging }),
  clearError: () => set({ error: null }),

  fetchConfig: async () => {
    try {
      const config = await invoke<AppConfig>('get_config');
      set({ config, error: null });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  saveConfig: async (config) => {
    set({ loading: true, error: null });
    try {
      const saved = await invoke<AppConfig>('save_config', { config });
      set({ config: saved });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  fetchPresets: async () => {
    try {
      const presets = await invoke<ProviderPreset[]>('list_provider_presets');
      set({ presets });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  upsertProvider: async (provider) => {
    set({ loading: true, error: null });
    try {
      const config = await invoke<AppConfig>('upsert_provider', { provider });
      set({ config });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  deleteProvider: async (id) => {
    set({ loading: true, error: null });
    try {
      const config = await invoke<AppConfig>('delete_provider', { id });
      set({ config });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  setOverviewRange: (range) => {
    set({ overviewRange: range });
    void get().fetchOverview(range);
  },

  fetchOverview: async (range) => {
    const targetRange = range ?? get().overviewRange;
    try {
      const overview = await invoke<Overview>('get_overview', { range: targetRange });
      set({ overview, error: null });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  fetchRequests: async (params) => {
    try {
      const requests = await invoke<RequestRecord[]>('list_requests', {
        params: params ?? { limit: 50 },
      });
      set({ requests, error: null });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  fetchProxyStatus: async () => {
    try {
      const proxyStatus = await invoke<ProxyStatus>('get_proxy_status');
      set({ proxyStatus });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  restartProxy: async () => {
    set({ loading: true, error: null });
    try {
      const proxyStatus = await invoke<ProxyStatus>('restart_proxy');
      set({ proxyStatus });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  fetchBalances: async () => {
    try {
      const balances = await invoke<BalanceSnapshot[]>('get_balances');
      set({ balances });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  refreshBalances: async () => {
    set({ loading: true, error: null });
    try {
      const balances = await invoke<BalanceSnapshot[]>('refresh_balances');
      set({ balances });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  setBalanceKey: async (providerId, key) => {
    set({ loading: true, error: null });
    try {
      await invoke('set_balance_key', { providerId, key });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  clearBalanceKey: async (providerId) => {
    set({ loading: true, error: null });
    try {
      await invoke('clear_balance_key', { providerId });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  fetchPricing: async () => {
    try {
      const pricing = await invoke<PricingTable>('get_pricing');
      set({ pricing });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  savePricing: async (pricing) => {
    set({ loading: true, error: null });
    try {
      const saved = await invoke<PricingTable>('save_pricing', { pricing });
      set({ pricing: saved });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    } finally {
      set({ loading: false });
    }
  },

  exportCsv: async (range) => {
    try {
      return await invoke<string>('export_csv', { range });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    }
  },

  fetchAutostart: async () => {
    try {
      const autostart = await invoke<boolean>('get_autostart');
      set({ autostart });
    } catch (e) {
      set({ error: toErrorMessage(e) });
    }
  },

  setAutostart: async (enabled) => {
    try {
      const autostart = await invoke<boolean>('set_autostart', { enabled });
      set({ autostart, error: null });
    } catch (e) {
      set({ error: toErrorMessage(e) });
      throw e;
    }
  },

  subscribeEvents: () => {
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    const register = (promise: Promise<UnlistenFn>) => {
      promise
        .then((fn) => {
          if (disposed) fn();
          else unlisteners.push(fn);
        })
        .catch(() => {
          /* ignore listener failure during unmount */
        });
    };

    register(
      listen<RequestRecordedEvent>(EVENTS.REQUEST_RECORDED, (event) => {
        const rec = event.payload;
        if (!rec) return;
        set((state) => ({
          requests: [rec, ...state.requests.filter((r) => r.id !== rec.id)].slice(0, 200),
        }));
        void get().fetchOverview();
      }),
    );

    register(
      listen<BalancesUpdatedEvent>(EVENTS.BALANCES_UPDATED, (event) => {
        if (Array.isArray(event.payload)) {
          set({ balances: event.payload });
        } else {
          void get().fetchBalances();
        }
      }),
    );

    register(
      listen<ProxyStatusEvent>(EVENTS.PROXY_STATUS, (event) => {
        if (event.payload) {
          set({ proxyStatus: event.payload });
        }
      }),
    );

    return () => {
      disposed = true;
      for (const fn of unlisteners) fn();
    };
  },
}));
