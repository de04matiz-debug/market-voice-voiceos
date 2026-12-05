import { safeJson } from "./http";
import { normalizeSymbol } from "./news";
import type { Candle, MarketSnapshot } from "./types";

/** Replaceable public market-data adapter. No private API, signing, balances or orders. */
export async function publicSpotMarket(raw: string, now = Date.now()): Promise<MarketSnapshot> {
  const symbol = normalizeSymbol(raw) + "USDT";
  const base = "https://api.bybit.com/v5/market";
  const urls = [`${base}/tickers?category=spot&symbol=${symbol}`, `${base}/kline?category=spot&symbol=${symbol}&interval=5&limit=300`];
  const [ticker, kline] = await Promise.all(urls.map(url => safeJson(url)));
  if (ticker.retCode !== 0 || kline.retCode !== 0) throw new Error("Публичные рыночные данные недоступны");
  const t = ticker.result?.list?.[0];
  if (!t || !Array.isArray(kline.result?.list)) throw new Error(`Нет спотовых данных для ${symbol}`);
  const candles: Candle[] = kline.result.list.map((r: string[]) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }))
    .filter((c: Candle) => c.time + 300_000 <= now).sort((a: Candle, b: Candle) => a.time - b.time);
  const asOf = Number(ticker.time);
  if (!Number.isFinite(asOf)) throw new Error("У котировки нет времени биржи");
  // The exchange clock can lead the workstation slightly. Keep the original
  // timestamp and wait for it before validating, without accepting future data.
  const leadMs = asOf - Date.now();
  if (leadMs > 0 && leadMs <= 5_000) {
    await new Promise(resolve => setTimeout(resolve, leadMs + 1));
  }
  const positive = (v: unknown) => Number(v) > 0 && Number.isFinite(Number(v)) ? Number(v) : null;
  return { symbol, product: "spot", currency: "USDT", as_of: new Date(asOf).toISOString(), last: Number(t.lastPrice),
    bid: positive(t.bid1Price), ask: positive(t.ask1Price), turnover_24h: Number(t.turnover24h),
    change_24h: Number(t.price24hPcnt), interval_minutes: 5, candles, urls };
}
