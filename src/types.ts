export type Protocol =
  | 'openai_chat'
  | 'openai_responses'
  | 'anthropic_messages'
  | 'gemini';

export type OverviewRange = 'today' | '7d' | '30d';

export type EdgeState = 'docked' | 'hovering' | 'expanded';

export type DockSide = 'left' | 'right';

export interface ProxyConfig {
  port: number;
  enabled: boolean;
}

export interface ProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  protocol: Protocol;
  currency: string;
  injectStreamUsage: boolean;
  balanceAdapter?: string;
}

export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  protocol: Protocol;
  currency: string;
  injectStreamUsage: boolean;
  balanceAdapter?: string;
  docsUrl?: string;
  note?: string;
  sourceUrl?: string;
}

export interface BudgetConfig {
  daily?: number;
  currency: string;
}

export interface AppConfig {
  version: number;
  proxy: ProxyConfig;
  providers: ProviderConfig[];
  budget: BudgetConfig;
  retentionDays: number;
  balanceRefreshMinutes: number;
}

export interface RequestRecord {
  id: number;
  ts: number;
  tool: string;
  providerId: string;
  model: string;
  keyMask: string;
  protocol: Protocol;
  stream: boolean;
  status: number;
  latencyMs: number;
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  cost: number;
  currency: string;
  error?: string;
}

export interface ListRequestsParams {
  limit?: number;
  before?: number;
  providerId?: string;
  tool?: string;
}

export interface BalanceSnapshot {
  id: number;
  ts: number;
  providerId: string;
  currency: string;
  balance: number;
  rawJson: string;
}

export interface CurrencyTotal {
  currency: string;
  cost: number;
  requests: number;
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
}

export interface ToolBreakdown {
  tool: string;
  currency: string;
  cost: number;
  requests: number;
  input: number;
  output: number;
}

export interface ProviderBreakdown {
  providerId: string;
  currency: string;
  cost: number;
  requests: number;
  input: number;
  output: number;
}

export interface ModelBreakdown {
  model: string;
  providerId: string;
  currency: string;
  cost: number;
  requests: number;
  input: number;
  output: number;
}

export interface DailyBucket {
  date: string;
  currency: string;
  cost: number;
  requests: number;
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
}

export interface Overview {
  range: OverviewRange;
  sinceTs: number;
  totalRequests: number;
  totalErrors: number;
  lastRequestTs?: number;
  totalsByCurrency: CurrencyTotal[];
  byTool: ToolBreakdown[];
  byProvider: ProviderBreakdown[];
  byModel: ModelBreakdown[];
  daily: DailyBucket[];
}

export interface ProxyStatus {
  running: boolean;
  port: number;
  error?: string;
}

export interface PricingRule {
  provider?: string;
  pattern: string;
  currency: string;
  input: number | null;
  input_cache_hit: number | null;
  cache_write: number | null;
  output: number | null;
  sourceUrl?: string;
  updatedAt?: string;
  note?: string;
}

export interface PricingTable {
  updatedAt: string;
  rules: PricingRule[];
}

// Backend Tauri event names & payloads
export const EVENTS = {
  REQUEST_RECORDED: 'request-recorded',
  BALANCES_UPDATED: 'balances-updated',
  PROXY_STATUS: 'proxy-status',
} as const;

export type RequestRecordedEvent = RequestRecord;
export type BalancesUpdatedEvent = BalanceSnapshot[];
export type ProxyStatusEvent = ProxyStatus;
