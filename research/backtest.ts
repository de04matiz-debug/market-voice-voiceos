import type { Candle } from "./types";

export interface ExitComparisonInput {
  candles: Candle[]; signals: { entry_time: number; known_at: number }[];
  stop_pct: number; target_pct: number; max_bars: number; partial_fraction: number;
  trailing_pct: number; fee_bps_per_side: number; slippage_bps_per_side: number;
}
/** Compares exits on supplied point-in-time signals. Does not invent historical news. */
export function compareExits(input: ExitComparisonInput, now = Date.now()) {
  const { candles, signals } = input;
  if (candles.length < 2 || !signals.length) throw new Error("Нужны свечи и сигналы с временем их доступности");
  const step = candles[1]!.time - candles[0]!.time;
  if (step <= 0 || !Number.isFinite(step)) throw new Error("Некорректный интервал свечей");
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (![c.time, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) || c.low <= 0 || c.volume < 0 ||
        c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) || c.time + step > now ||
        (i > 0 && c.time - candles[i - 1]!.time !== step)) throw new Error("Некорректные, незакрытые или несмежные свечи");
  }
  if (!(input.stop_pct > 0 && input.stop_pct < 100 && input.target_pct > 0 && input.target_pct < 100 &&
      input.trailing_pct > 0 && input.trailing_pct < 100 && input.partial_fraction > 0 && input.partial_fraction < 1 &&
      Number.isInteger(input.max_bars) && input.max_bars >= 1 && input.fee_bps_per_side >= 0 && input.slippage_bps_per_side >= 0)) throw new Error("Некорректные правила выхода");
  const fee = input.fee_bps_per_side / 10000, slip = input.slippage_bps_per_side / 10000;
  const simulate = (index: number, partial: boolean) => {
    const entry = candles[index]!.open * (1 + slip), target = entry * (1 + input.target_pct / 100);
    let stop = entry * (1 - input.stop_pct / 100), remaining = 1, proceeds = 0, firstTarget = false;
    let end = index, reason = "time_limit", ambiguous = 0;
    const sell = (qty: number, price: number) => { proceeds += qty * price * (1 - slip) * (1 - fee); remaining -= qty; };
    for (let j = index; j < index + input.max_bars; j++) {
      const bar = candles[j]!; end = j;
      if (bar.low <= stop && bar.high >= target && !firstTarget) ambiguous++;
      // Conservative OHLC convention: a gap fills at open; otherwise stop precedes target.
      if (bar.open <= stop) { sell(remaining, bar.open); reason = "gap_stop"; break; }
      if (bar.low <= stop) { sell(remaining, stop); reason = firstTarget ? "trailing_stop" : "stop"; break; }
      if (!firstTarget && bar.high >= target) {
        sell(partial ? input.partial_fraction : remaining, target); firstTarget = true;
        if (!partial) { reason = "target"; break; }
      }
      if (j === index + input.max_bars - 1) { sell(remaining, bar.close); break; }
      // Trailing level uses a completed close and becomes active on the next bar.
      if (partial && firstTarget) stop = Math.max(stop, bar.close * (1 - input.trailing_pct / 100));
    }
    return { entry_time: candles[index]!.time, exit_time: candles[end]!.time + step,
      net_return: proceeds / (entry * (1 + fee)) - 1, reason, ambiguous_bars: ambiguous };
  };
  const times = new Set<number>();
  const rows = [...signals].sort((a, b) => a.entry_time - b.entry_time).map(signal => {
    if (!Number.isFinite(signal.known_at) || signal.known_at > signal.entry_time || times.has(signal.entry_time)) throw new Error("Сигнал недоступен на момент входа или повторяется");
    times.add(signal.entry_time);
    const index = candles.findIndex(c => c.time === signal.entry_time);
    if (index < 0 || index + input.max_bars > candles.length) throw new Error("Для сигнала нет полного будущего горизонта проверки");
    return { full: simulate(index, false), partial: simulate(index, true) };
  });
  const summary = (key: "full" | "partial", part: typeof rows) => ({
    count: part.length, average_net_return: part.length ? part.reduce((s, r) => s + r[key].net_return, 0) / part.length : null,
    win_rate: part.length ? part.filter(r => r[key].net_return > 0).length / part.length : null,
    worst_return: part.length ? Math.min(...part.map(r => r[key].net_return)) : null,
    ambiguous_bars: part.reduce((s, r) => s + r[key].ambiguous_bars, 0),
  });
  const split = Math.floor(rows.length * 0.7);
  return { full_exit: summary("full", rows), partial_with_trailing: summary("partial", rows), trades: rows,
    chronological_holdout: rows.length >= 10 ? { split: "70% early / 30% late; parameters supplied, not optimized",
      full: summary("full", rows.slice(split)), partial: summary("partial", rows.slice(split)) } : null,
    limitations: ["Это сравнение выходов, не проверка стратегии поиска новостей", "Доходность каждой идеи отдельно; пересекающиеся сигналы не суммируются в доходность портфеля", "При касании стопа и цели в одной свече первым считается стоп; комиссии и проскальзывание учтены", "Не включает сетевые задержки, точность лота, ликвидации и реальный стакан", ...(rows.length < 30 ? ["Малая выборка: меньше 30 сигналов"] : [])] };
}
