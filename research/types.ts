/** Read-only contracts. Exchange/auth/order code belongs to the integration team. */
export type AccessLevel = "read" | "suggest" | "trade";
export interface FeedSource {
  id: string; name: string; kind: "rss" | "telegram"; url: string; paywall?: boolean;
  publisher?: string; primary?: boolean;
}
export interface Evidence {
  id: string; title: string; excerpt: string; url: string; publisher: string;
  source: string; published_at: string | null; retrieved_at: string;
  access: "headline" | "excerpt" | "post"; primary: boolean;
  duplicate_urls: string[];
}
export interface SourceHealth {
  source: string; url: string; status: "ok" | "empty" | "unavailable" | "not_configured";
  count: number; detail?: string;
}
export interface NewsResult {
  evidence: Evidence[]; macro_evidence: Evidence[]; sources: SourceHealth[]; excluded: number; query: string;
}
export interface Candle {
  time: number; open: number; high: number; low: number; close: number; volume: number;
}
export interface MarketSnapshot {
  symbol: string; product: string; currency: "USDT"; as_of: string;
  last: number; bid: number | null; ask: number | null; turnover_24h: number;
  change_24h: number; interval_minutes: number; candles: Candle[]; urls: string[];
}
export interface Holding { coin: string; amount: number; usd: number }
export interface PortfolioSnapshot {
  connected: boolean; account: string; total: number; holdings: Holding[];
  /** Integration should supply exchange timestamp and spendable cash, not wallet balance. */
  as_of?: string; available_usdt?: number;
}
export interface ClosedTrade {
  id: string; symbol: string; side: "long" | "short"; quantity: number;
  entry_price: number; exit_price: number; fees_usdt: number; funding_usdt: number;
  opened_at: string; closed_at: string;
}
export interface RiskPolicy {
  budget_usdt: number; max_position_pct: number; risk_per_trade_pct: number;
  max_daily_loss_pct: number; daily_pnl_usdt: number; available_usdt: number;
  current_exposure_usdt: number; max_spread_bps: number; min_turnover_usdt: number;
  total_exposure_usdt: number; reserved_usdt: number;
  fee_bps_per_side: number; slippage_bps_per_side: number; min_net_reward_risk: number;
  portfolio_as_of: string;
}
export interface ResearchDependencies {
  sources(): Promise<FeedSource[]>;
  portfolio(): Promise<PortfolioSnapshot>;
  market?(symbol: string, now: number): Promise<MarketSnapshot>;
  news?(input: { symbol: string; question?: string; hours?: number; web?: boolean }, sources: FeedSource[], now: number): Promise<NewsResult>;
  now?: () => number;
}
