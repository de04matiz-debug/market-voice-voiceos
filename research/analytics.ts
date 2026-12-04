import type { Candle, ClosedTrade, MarketSnapshot, PortfolioSnapshot, RiskPolicy } from "./types";

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export function validateMarket(m: MarketSnapshot, now: number): string[] {
  const issues: string[] = [];
  const time = Date.parse(m.as_of), step = m.interval_minutes * 60_000;
  if (!Number.isFinite(time) || time > now || now - time > 120_000) issues.push("Котировка устарела, датирована будущим или не имеет времени");
  if (![m.last, m.turnover_24h].every(Number.isFinite) || m.last <= 0 || m.turnover_24h < 0 || !Number.isFinite(m.change_24h)) issues.push("Некорректная цена или оборот");
  if (!Number.isFinite(step) || step <= 0) issues.push("Неизвестный интервал свечей");
  if (m.candles.length < 60) issues.push("Недостаточно закрытых свечей (нужно 60)");
  const last = m.candles.at(-1);
  if (!last || !Number.isFinite(last.time) || last.time + step > now || now - (last.time + step) > 2 * step) issues.push("История свечей устарела или содержит незакрытую свечу");
  for (let i = 0; i < m.candles.length; i++) {
    const c = m.candles[i]!;
    if (![c.time, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) || c.low <= 0 || c.volume < 0 ||
        c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) || c.high < c.low ||
        c.time + step > now || (i > 0 && c.time - m.candles[i - 1]!.time !== step)) {
      issues.push("Пропуски, дубли или некорректные OHLCV в истории"); break;
    }
  }
  return issues;
}
export function marketMetrics(m: MarketSnapshot, now: number) {
  const issues = validateMarket(m, now);
  if (issues.length) return { valid: false as const, issues, data: null };
  const c = m.candles, prices = c.map(x => x.close), last = prices.at(-1)!;
  const sma20 = mean(prices.slice(-20)), sma50 = mean(prices.slice(-50));
  let gain = 0, loss = 0;
  for (let i = 1; i <= 14; i++) { const d = prices[i]! - prices[i - 1]!; gain += Math.max(d, 0) / 14; loss += Math.max(-d, 0) / 14; }
  for (let i = 15; i < prices.length; i++) { const d = prices[i]! - prices[i - 1]!; gain = (gain * 13 + Math.max(d, 0)) / 14; loss = (loss * 13 + Math.max(-d, 0)) / 14; }
  const rsi14 = gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  const tr = c.slice(1).map((x, i) => Math.max(x.high - x.low, Math.abs(x.high - c[i]!.close), Math.abs(x.low - c[i]!.close)));
  let atr14 = mean(tr.slice(0, 14)); for (const x of tr.slice(14)) atr14 = (atr14 * 13 + x) / 14;
  const returns = prices.slice(1).map((x, i) => Math.log(x / prices[i]!));
  const avgReturn = mean(returns);
  const barVol = Math.sqrt(returns.reduce((sum, r) => sum + (r - avgReturn) ** 2, 0) / (returns.length - 1));
  let peak = prices[0]!, maxDD = 0; for (const price of prices) { peak = Math.max(peak, price); maxDD = Math.max(maxDD, 1 - price / peak); }
  const prior = c.slice(-25, -1), low = Math.min(...prior.map(x => x.low)), high = Math.max(...prior.map(x => x.high));
  const previousVolume = mean(c.slice(-21, -1).map(x => x.volume));
  const spread_bps = m.bid !== null && m.ask !== null && m.bid > 0 && m.ask >= m.bid ? (m.ask - m.bid) / ((m.ask + m.bid) / 2) * 10_000 : null;
  const hourBars = Math.round(60 / m.interval_minutes);
  const return_1h = prices.length > hourBars ? last / prices[prices.length - 1 - hourBars]! - 1 : null;
  const recovery = last > sma20 && last > c.at(-2)!.close && last / low - 1 > 0.005 && high / low - 1 > 0.015;
  const momentum = last > sma20 && sma20 > sma50 && (return_1h ?? 0) > 0 && rsi14 < 75;
  return { valid: true as const, issues, data: {
    close: last, sma20, sma50, rsi14, atr14, atr_pct: atr14 / last,
    return_1h, change_24h: m.change_24h, spread_bps, turnover_24h_usdt: m.turnover_24h,
    volume_ratio: previousVolume > 0 ? c.at(-1)!.volume / previousVolume : null,
    volatility_per_bar: barVol, max_drawdown_in_sample: maxDD, support: low, resistance: high,
    recovery_candidate: recovery, momentum_candidate: momentum, trend: last > sma20 && sma20 > sma50 ? "up" : last < sma20 && sma20 < sma50 ? "down" : "mixed",
    bars: c.length, interval_minutes: m.interval_minutes,
    period_start: new Date(c[0]!.time).toISOString(), period_end: new Date(c.at(-1)!.time + m.interval_minutes * 60_000).toISOString(),
  } };
}
export function relativeReturn(asset: MarketSnapshot, benchmark: MarketSnapshot) {
  const other = new Map(benchmark.candles.map(c => [c.time, c.close]));
  const paired = asset.candles.filter(c => other.has(c.time));
  if (paired.length < 20) return null;
  const first = paired[0]!, last = paired.at(-1)!;
  const ar = last.close / first.close - 1, br = other.get(last.time)! / other.get(first.time)! - 1;
  const x = paired.slice(1).map((c, i) => Math.log(c.close / paired[i]!.close));
  const y = paired.slice(1).map((c, i) => Math.log(other.get(c.time)! / other.get(paired[i]!.time)!));
  const mx = mean(x), my = mean(y), sx = x.reduce((s, v) => s + (v - mx) ** 2, 0), sy = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const cov = x.reduce((s, v, i) => s + (v - mx) * (y[i]! - my), 0);
  return { benchmark: benchmark.symbol, asset_return: ar, benchmark_return: br, excess_return: ar - br,
    correlation: sx > 0 && sy > 0 ? cov / Math.sqrt(sx * sy) : null, paired_bars: paired.length };
}
export function portfolioMetrics(pf: PortfolioSnapshot, now = Date.now()) {
  if (!Number.isFinite(pf.total) || pf.total < 0 || pf.holdings.some(h => !Number.isFinite(h.usd) || !Number.isFinite(h.amount) || h.usd < 0 || h.amount < 0)) throw new Error("Некорректный снимок портфеля");
  const merged = new Map<string, { coin: string; amount: number; usd: number }>();
  for (const h of pf.holdings) { const key = h.coin.toUpperCase(); const old = merged.get(key); merged.set(key, old ? { coin: key, amount: old.amount + h.amount, usd: old.usd + h.usd } : { ...h, coin: key }); }
  const holdings = [...merged.values()].sort((a, b) => b.usd - a.usd);
  const valued = holdings.reduce((s, h) => s + h.usd, 0);
  const warnings: string[] = ["Снимок содержит балансы; деривативы, обязательства, заявки и зарезервированные средства должны передаваться отдельным адаптером"];
  const asOf = Date.parse(pf.as_of ?? "");
  if (!Number.isFinite(asOf) || asOf > now || now - asOf > 120_000) warnings.push("Время снимка не подтверждено или снимок устарел; доступные для сделки средства не определяются");
  if (!pf.connected) warnings.push("Это демонстрационный портфель, не реальные активы пользователя");
  if (Math.abs(valued - pf.total) > Math.max(1, pf.total * 0.01)) warnings.push("Стоимость балансов отличается от equity; доли рассчитаны по оценённым балансам");
  const rows = holdings.map(h => ({ ...h, weight: valued > 0 ? h.usd / valued : 0 }));
  const stable = rows.filter(h => ["USDT", "USDC", "DAI"].includes(h.coin)).reduce((s, h) => s + h.usd, 0);
  return { account: pf.account, demo: !pf.connected, equity_usdt: pf.total, valued_holdings_usdt: valued,
    holdings: rows, concentration_hhi: rows.reduce((s, h) => s + h.weight ** 2, 0),
    largest_weight: rows[0]?.weight ?? 0, stablecoin_usdt: stable,
    available_usdt: Number.isFinite(asOf) && now - asOf <= 120_000 && asOf <= now ? pf.available_usdt ?? null : null,
    warnings };
}
export function reviewTrades(trades: ClosedTrade[], now = Date.now()) {
  const seen = new Set<string>();
  const rows = trades.map(t => {
    if (!t.id || seen.has(t.id)) throw new Error("Пустой или повторный id сделки"); seen.add(t.id);
    const start = Date.parse(t.opened_at), end = Date.parse(t.closed_at);
    if (![t.quantity, t.entry_price, t.exit_price, t.fees_usdt, t.funding_usdt, start, end].every(Number.isFinite) ||
        t.quantity <= 0 || t.entry_price <= 0 || t.exit_price <= 0 || t.fees_usdt < 0 || start > end || end > now || !["long", "short"].includes(t.side)) throw new Error(`Некорректная закрытая сделка ${t.id}`);
    const gross = (t.exit_price - t.entry_price) * t.quantity * (t.side === "long" ? 1 : -1);
    return { ...t, gross_pnl_usdt: gross, net_pnl_usdt: gross - t.fees_usdt - t.funding_usdt, holding_minutes: (end - start) / 60000 };
  }).sort((a, b) => Date.parse(a.closed_at) - Date.parse(b.closed_at));
  const summarize = (r: typeof rows) => {
    const wins = r.filter(t => t.net_pnl_usdt > 0), losses = r.filter(t => t.net_pnl_usdt < 0);
    const profit = wins.reduce((s, t) => s + t.net_pnl_usdt, 0), loss = -losses.reduce((s, t) => s + t.net_pnl_usdt, 0);
    let cumulative = 0, peak = 0, dd = 0, streak = 0, maxLossStreak = 0;
    for (const t of r) { cumulative += t.net_pnl_usdt; peak = Math.max(peak, cumulative); dd = Math.max(dd, peak - cumulative); streak = t.net_pnl_usdt < 0 ? streak + 1 : 0; maxLossStreak = Math.max(maxLossStreak, streak); }
    return { count: r.length, wins: wins.length, losses: losses.length, breakeven: r.length - wins.length - losses.length,
      net_pnl_usdt: profit - loss, fees_usdt: r.reduce((s, t) => s + t.fees_usdt, 0),
      funding_usdt: r.reduce((s, t) => s + t.funding_usdt, 0),
      win_rate: r.length ? wins.length / r.length : null, profit_factor: loss > 0 ? profit / loss : null,
      average_net_pnl_usdt: r.length ? (profit - loss) / r.length : null,
      max_closed_pnl_drawdown_usdt: dd, max_loss_streak: maxLossStreak,
      average_holding_minutes: r.length ? mean(r.map(t => t.holding_minutes)) : null };
  };
  return { summary: summarize(rows), by_asset: [...new Set(rows.map(r => r.symbol))].map(symbol => ({ symbol, ...summarize(rows.filter(t => t.symbol === symbol)) })),
    trades: rows, limitations: ["Только переданные закрытые сделки; открытый PnL и полная просадка счёта не вычисляются", "Выборка не подтверждает будущую доходность и не меняет правила автоматически", ...(rows.length < 30 ? ["Малая выборка: меньше 30 сделок"] : [])] };
}
export function sizeLongPlan(entry: number, stop: number, target: number, policy: RiskPolicy, now: number) {
  const p = policy, blockers: string[] = [];
  if (![entry, stop, target, p.budget_usdt, p.risk_per_trade_pct, p.max_position_pct, p.max_daily_loss_pct,
      p.max_spread_bps, p.min_turnover_usdt, p.min_net_reward_risk, p.available_usdt, p.daily_pnl_usdt,
      p.current_exposure_usdt, p.total_exposure_usdt, p.reserved_usdt, p.fee_bps_per_side, p.slippage_bps_per_side].every(Number.isFinite) ||
      ![p.budget_usdt, p.risk_per_trade_pct, p.max_position_pct, p.max_daily_loss_pct, p.max_spread_bps, p.min_turnover_usdt, p.min_net_reward_risk].every(v => v > 0) ||
      [p.risk_per_trade_pct, p.max_position_pct, p.max_daily_loss_pct].some(v => v > 100) ||
      [p.available_usdt, p.current_exposure_usdt, p.total_exposure_usdt, p.reserved_usdt, p.fee_bps_per_side, p.slippage_bps_per_side].some(v => v < 0) ||
      p.total_exposure_usdt < p.current_exposure_usdt ||
      !(stop > 0 && stop < entry && target > entry)) throw new Error("Некорректная политика риска или уровни long-сценария");
  const time = Date.parse(p.portfolio_as_of);
  if (!Number.isFinite(time) || time > now || now - time > 120_000) blockers.push("Устарел снимок средств и дневного результата");
  if (-p.daily_pnl_usdt >= p.budget_usdt * p.max_daily_loss_pct / 100) blockers.push("Достигнут дневной лимит: новые входы запрещены, действующие выходы сохраняются");
  const oneSide = (p.fee_bps_per_side + p.slippage_bps_per_side) / 10_000;
  const lossPerUnit = entry - stop + (entry + stop) * oneSide;
  const rewardPerUnit = target - entry - (entry + target) * oneSide;
  const netRR = rewardPerUnit / lossPerUnit;
  if (netRR < p.min_net_reward_risk) blockers.push("Соотношение результата к риску после расходов ниже лимита");
  const capacity = Math.max(0, Math.min(p.budget_usdt * p.max_position_pct / 100 - p.current_exposure_usdt,
    (p.budget_usdt - p.total_exposure_usdt - p.reserved_usdt) / (1 + oneSide), p.available_usdt / (1 + oneSide)));
  const dailyRoom = Math.max(0, p.budget_usdt * p.max_daily_loss_pct / 100 + Math.min(0, p.daily_pnl_usdt));
  const qty = Math.floor(Math.min(p.budget_usdt * p.risk_per_trade_pct / 100, dailyRoom) / lossPerUnit * 1e8) / 1e8;
  const quantity = Math.min(qty, Math.floor(capacity / entry * 1e8) / 1e8);
  if (quantity <= 0) blockers.push("Нет свободного бюджета, лимита позиции или средств");
  return { entry, stop, target, quantity, notional_usdt: quantity * entry,
    estimated_loss_at_stop_usdt: quantity * lossPerUnit, estimated_profit_at_target_usdt: quantity * rewardPerUnit,
    net_reward_risk: netRR, blockers, assumptions: "Расходы оценочные; гэп может увеличить убыток. Округление и min order проверяет исполнитель" };
}
