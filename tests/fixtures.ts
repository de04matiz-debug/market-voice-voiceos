import type { Candle, MarketSnapshot, NewsResult, RiskPolicy } from "../research/types";
export const NOW = Date.parse("2026-12-04T17:00:00Z");
export function market(symbol = "ETH"): MarketSnapshot {
  const candles: Candle[] = Array.from({ length: 300 }, (_, i) => {
    const close = 100 + i * 0.04 + (i % 2 ? 0.1 : -0.1);
    return { time: NOW - (300 - i) * 300_000, open: close - 0.03, high: close + 0.3, low: close - 0.3, close, volume: 100 + i % 7 };
  });
  const last = candles.at(-1)!.close;
  return { symbol: symbol + "USDT", product: "spot", currency: "USDT", as_of: new Date(NOW).toISOString(), last,
    bid: last - 0.01, ask: last + 0.01, turnover_24h: 50_000_000, change_24h: 0.02,
    interval_minutes: 5, candles, urls: ["https://api.bybit.com/v5/market/tickers"] };
}
export function news(): NewsResult {
  return { evidence: [{ id: "primary1", title: "Ethereum protocol update", excerpt: "Ethereum published a protocol update.",
    url: "https://blog.ethereum.org/update", publisher: "blog.ethereum.org", source: "Ethereum Blog", primary: true,
    published_at: new Date(NOW - 3600_000).toISOString(), retrieved_at: new Date(NOW).toISOString(), access: "excerpt", duplicate_urls: [] }],
    macro_evidence: [], sources: [{ source: "Ethereum Blog", url: "https://blog.ethereum.org/feed.xml", status: "ok", count: 1 }], excluded: 0, query: "ETH" };
}
export function policy(): RiskPolicy {
  return { budget_usdt: 10000, max_position_pct: 10, risk_per_trade_pct: 1, max_daily_loss_pct: 2,
    daily_pnl_usdt: 0, available_usdt: 500, current_exposure_usdt: 0, total_exposure_usdt: 0, reserved_usdt: 0, max_spread_bps: 20,
    min_turnover_usdt: 1_000_000, fee_bps_per_side: 10, slippage_bps_per_side: 10, min_net_reward_risk: 1.5,
    portfolio_as_of: new Date(NOW).toISOString() };
}
