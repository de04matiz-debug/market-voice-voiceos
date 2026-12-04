import { describe, test, expect } from "bun:test";
import { marketMetrics, relativeReturn, portfolioMetrics, reviewTrades, sizeLongPlan } from "../research/analytics";
import { compareExits } from "../research/backtest";
import { market, NOW, policy } from "./fixtures";
import type { ClosedTrade } from "../research/types";

describe("closed-candle market analysis", () => {
  test("valid contiguous candles, RSI/ATR and spread", () => {
    const r = marketMetrics(market(), NOW); expect(r.valid).toBe(true);
    expect(r.data!.rsi14).toBeGreaterThanOrEqual(0); expect(r.data!.rsi14).toBeLessThanOrEqual(100);
    expect(r.data!.atr14).toBeGreaterThan(0); expect(r.data!.spread_bps).toBeGreaterThan(0);
  });
  test("flat prices have neutral RSI and zero volatility", () => {
    const m = market(); m.candles = m.candles.map(c => ({ ...c, open: 100, close: 100, high: 100, low: 100 }));
    const r = marketMetrics(m, NOW); expect(r.data!.rsi14).toBe(50); expect(r.data!.volatility_per_bar).toBe(0);
  });
  test.each(["gap", "duplicate", "future", "bad_ohlc", "nan", "stale", "short"])("blocks %s history", kind => {
    const m = market();
    if (kind === "gap") m.candles.splice(10, 1);
    if (kind === "duplicate") m.candles[10]!.time = m.candles[9]!.time;
    if (kind === "future") m.candles.at(-1)!.time = NOW;
    if (kind === "bad_ohlc") m.candles[10]!.low = 1000;
    if (kind === "nan") m.last = NaN;
    if (kind === "stale") m.as_of = new Date(NOW - 120001).toISOString();
    if (kind === "short") m.candles = m.candles.slice(-10);
    expect(marketMetrics(m, NOW).valid).toBe(false);
  });
  test("future quote is rejected", () => { const m = market(); m.as_of = new Date(NOW + 1).toISOString(); expect(marketMetrics(m, NOW).valid).toBe(false); });
  test("unknown/crossed spread stays null", () => { const m = market(); m.bid = m.ask! + 1; expect(marketMetrics(m, NOW).data!.spread_bps).toBeNull(); });
  test("BTC comparisons align by timestamps", () => { const a = market(), b = market("BTC"); b.candles = b.candles.slice(10); const r = relativeReturn(a, b)!; expect(r.paired_bars).toBe(290); expect(r.correlation).toBeCloseTo(1); expect(r.excess_return).toBeCloseTo(0); });
});
describe("risk sizing", () => {
  test("cash includes entry costs and stop includes round-trip costs", () => { const r = sizeLongPlan(100, 95, 112.5, policy(), NOW); expect(r.notional_usdt * 1.002).toBeLessThanOrEqual(500); expect(r.estimated_loss_at_stop_usdt).toBeLessThanOrEqual(100); expect(r.net_reward_risk).toBeLessThan(2.5); });
  test("daily limit blocks at equality", () => { const p = policy(); p.daily_pnl_usdt = -200; const r = sizeLongPlan(100, 95, 112.5, p, NOW); expect(r.blockers.join()).toContain("Достигнут дневной"); expect(r.quantity).toBe(0); });
  test("loss just below daily limit limits additional risk", () => { const p = policy(); p.daily_pnl_usdt = -199; expect(sizeLongPlan(100, 95, 112.5, p, NOW).estimated_loss_at_stop_usdt).toBeLessThanOrEqual(1); });
  test("concentration subtracts existing exposure", () => { const p = policy(); p.current_exposure_usdt = 1000; p.total_exposure_usdt = 1000; expect(sizeLongPlan(100, 95, 112.5, p, NOW).quantity).toBe(0); });
  test("other positions and reserved orders consume the shared budget", () => { const p = policy(); p.total_exposure_usdt = 9900; p.reserved_usdt = 100; expect(sizeLongPlan(100, 95, 112.5, p, NOW).quantity).toBe(0); });
  test("stale portfolio blocks", () => { const p = policy(); p.portfolio_as_of = new Date(NOW - 120001).toISOString(); expect(sizeLongPlan(100, 95, 112.5, p, NOW).blockers.join()).toContain("Устарел"); });
  test("invalid risk and negative stop reject", () => { expect(() => sizeLongPlan(100, -1, 120, policy(), NOW)).toThrow(); const p = policy(); p.budget_usdt = NaN; expect(() => sizeLongPlan(100, 95, 120, p, NOW)).toThrow(); });
  test("fees can invalidate gross reward/risk", () => { const p = policy(); p.fee_bps_per_side = 100; expect(sizeLongPlan(100, 99, 102, p, NOW).blockers.length).toBeGreaterThan(0); });
});
describe("portfolio and closed trades", () => {
  test("merge holdings, explicit demo label, missing free cash", () => {
    const r = portfolioMetrics({ connected: false, account: "demo", total: 100, holdings: [{ coin: "BTC", amount: 1, usd: 20 }, { coin: "btc", amount: 2, usd: 30 }, { coin: "USDT", amount: 50, usd: 50 }] }, NOW);
    expect(r.holdings.length).toBe(2); expect(r.largest_weight).toBe(0.5); expect(r.demo).toBe(true); expect(r.available_usdt).toBeNull(); expect(r.concentration_hhi).toBe(0.5);
  });
  test("reject negative/nonfinite balances", () => { expect(() => portfolioMetrics({ connected: true, account: "x", total: 10, holdings: [{ coin: "BTC", amount: 1, usd: -1 }] })).toThrow(); });
  const base: ClosedTrade = { id: "1", symbol: "ETH", side: "long", quantity: 2, entry_price: 100, exit_price: 110, fees_usdt: 2, funding_usdt: 1, opened_at: new Date(NOW - 7200000).toISOString(), closed_at: new Date(NOW - 3600000).toISOString() };
  test("net PnL includes fees and signed funding", () => { const r = reviewTrades([base, { ...base, id: "2", side: "short", funding_usdt: -1 }], NOW); expect(r.trades[0]!.net_pnl_usdt).toBe(17); expect(r.trades[1]!.net_pnl_usdt).toBe(-21); expect(r.summary.net_pnl_usdt).toBe(-4); });
  test("reject duplicate IDs and future closures", () => { expect(() => reviewTrades([base, base], NOW)).toThrow(); expect(() => reviewTrades([{ ...base, closed_at: new Date(NOW + 1).toISOString() }], NOW)).toThrow(); });
  test("no trades does not invent a win rate", () => { const r = reviewTrades([], NOW); expect(r.summary.win_rate).toBeNull(); expect(r.summary.profit_factor).toBeNull(); });
});
describe("historical exit comparison", () => {
  const input = () => ({ candles: Array.from({ length: 4 }, (_, i) => ({ time: NOW - (4 - i) * 300000, open: 100, high: i === 0 ? 111 : 102, low: i === 0 ? 94 : 99, close: 100, volume: 100 })), signals: [{ entry_time: NOW - 1200000, known_at: NOW - 1200001 }], stop_pct: 5, target_pct: 10, max_bars: 3, partial_fraction: 0.5, trailing_pct: 2, fee_bps_per_side: 0, slippage_bps_per_side: 0 });
  test("ambiguous target and stop use stop first", () => { const r = compareExits(input(), NOW); expect(r.full_exit.average_net_return).toBeCloseTo(-0.05); expect(r.full_exit.ambiguous_bars).toBe(1); });
  test("partial sale and final time exit conserve position", () => { const x = input(); x.candles[0]!.low = 99; const r = compareExits(x, NOW); expect(r.full_exit.average_net_return).toBeCloseTo(0.1); expect(r.partial_with_trailing.average_net_return).toBeCloseTo(0.05); });
  test("entry and exit costs reduce result", () => { const x = input(); const before = compareExits(x, NOW).full_exit.average_net_return!; x.fee_bps_per_side = 10; x.slippage_bps_per_side = 10; expect(compareExits(x, NOW).full_exit.average_net_return!).toBeLessThan(before); });
  test("late signals and incomplete future are rejected", () => { const x = input(); x.signals[0]!.known_at = NOW; expect(() => compareExits(x, NOW)).toThrow(); const y = input(); y.max_bars = 5; expect(() => compareExits(y, NOW)).toThrow(); });
});
