import { createHash } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { publicUrl, safeJson, safeText, parallelMap } from "./http";
import type { Evidence, FeedSource, NewsResult, SourceHealth } from "./types";

const ALIASES: Record<string, string[]> = {
  BTC: ["bitcoin", "биткоин", "биткойн", "биток"], ETH: ["ethereum", "ether", "эфир", "эфириум"],
  SOL: ["solana", "солана", "соланы"], XRP: ["ripple", "рипл"], TON: ["toncoin", "тонкоин"],
  DOGE: ["dogecoin", "догекоин", "догикоин"], BNB: ["binance coin"], ADA: ["cardano", "кардано"],
  USDT: ["tether", "тезер"], USDC: ["usd coin"],
};
export function normalizeSymbol(raw: string): string {
  const word = raw.trim().toLowerCase();
  for (const [symbol, aliases] of Object.entries(ALIASES)) if (aliases.includes(word)) return symbol;
  const normalized = word.toUpperCase().replace(/(?:\/|-)?USDT$/, "");
  if (!/^[A-Z0-9]{2,15}$/.test(normalized)) throw new Error("Уточните один тикер, например BTC, ETH или SOL");
  return normalized;
}
function boundary(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}
export function mentionsAsset(text: string, symbol: string): boolean {
  return [symbol, ...(ALIASES[symbol] ?? [])].some(word => boundary(text, word));
}
export function plainText(value: unknown): string {
  return String(value ?? "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, v) => {
      const n = v[0].toLowerCase() === "x" ? parseInt(v.slice(1), 16) : Number(v);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }).replace(/\s+/g, " ").trim();
}
export function canonicalUrl(raw: string): string {
  const u = publicUrl(raw); u.hash = "";
  for (const key of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/i.test(key)) u.searchParams.delete(key);
  return u.href;
}
function publisher(src: FeedSource): string {
  if (src.publisher) return src.publisher;
  const u = new URL(src.url);
  return u.hostname === "t.me" ? `telegram:${u.pathname.split("/").filter(Boolean).at(-1)?.toLowerCase()}` : u.hostname.replace(/^www\./, "");
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const feedCache = new Map<string, { until: number; read: Promise<{ body: string; retrieved: number }> }>();
async function cachedFeed(url: string, allowed: Set<string>) {
  const cached = feedCache.get(url);
  if (cached && cached.until > Date.now()) return cached.read;
  if (feedCache.size >= 24) feedCache.delete(feedCache.keys().next().value!);
  const read = safeText(url, allowed).then(body => ({ body, retrieved: Date.now() }));
  feedCache.set(url, { until: Date.now() + 30_000, read });
  try { return await read; } catch (e) { feedCache.delete(url); throw e; }
}
const arr = (value: any): any[] => value == null ? [] : Array.isArray(value) ? value : [value];
const textOf = (value: any): string => plainText(typeof value === "object" ? value?.["#text"] : value);
function evidence(src: FeedSource, title: string, excerpt: string, url: string, date: string, now: number): Evidence | null {
  try {
    const link = canonicalUrl(url); const ms = Date.parse(date);
    return { id: hash(link), title: plainText(title).slice(0, 400), excerpt: src.paywall ? "" : plainText(excerpt).slice(0, 2000),
      url: link, publisher: publisher(src), source: src.name,
      published_at: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      retrieved_at: new Date(now).toISOString(), access: src.paywall ? "headline" : src.kind === "telegram" ? "post" : "excerpt",
      primary: src.primary === true, duplicate_urls: [] };
  } catch { return null; }
}
export function parseFeed(body: string, src: FeedSource, now: number): Evidence[] {
  // External entities/DTD are never expanded. Bound XML before parsing.
  if (body.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error("Недопустимый XML");
  if (XMLValidator.validate(body) !== true) throw new Error("Некорректная RSS/Atom-лента");
  const xml = new XMLParser({ ignoreAttributes: false, parseTagValue: false, processEntities: false }).parse(body);
  const rss = arr(xml.rss?.channel?.item ?? xml["rdf:RDF"]?.item);
  const entries = rss.length ? rss : arr(xml.feed?.entry);
  return entries.slice(0, 150).map((item) => {
    const links = arr(item.link);
    const url = links.find((l: any) => l?.["@_rel"] === "alternate")?.["@_href"] ??
      links.find((l: any) => l?.["@_href"])?.["@_href"] ?? textOf(item.link);
    return evidence(src, textOf(item.title), textOf(item.description ?? item.summary ?? item.content),
      url, textOf(item.pubDate ?? item.published ?? item.updated ?? item["dc:date"]), now);
  }).filter((e): e is Evidence => e !== null && e.title.length > 0);
}
export function parseTelegram(body: string, src: FeedSource, now: number): Evidence[] {
  const items: Evidence[] = [];
  for (const part of body.split('class="tgme_widget_message_wrap').slice(1, 101)) {
    const post = part.match(/data-post="([a-z0-9_]+\/[0-9]+)"/i)?.[1];
    const content = part.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const date = part.match(/<time[^>]*datetime="([^"]+)"/)?.[1] ?? "";
    if (!post || !content) continue;
    const e = evidence(src, plainText(content).slice(0, 240), content, `https://t.me/${post}`, date, now);
    if (e) items.push(e);
  }
  return items;
}
/** Deduplication is conservative; two publishers do not prove independent confirmation. */
export function deduplicate(items: Evidence[]): Evidence[] {
  const seen = new Map<string, Evidence>(); const urls = new Map<string, Evidence>();
  for (const item of items) {
    const key = item.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const old = urls.get(item.url) ?? seen.get(key);
    if (old) { if (item.url !== old.url && !old.duplicate_urls.includes(item.url)) old.duplicate_urls.push(item.url); continue; }
    const copy = { ...item, duplicate_urls: [...item.duplicate_urls] }; seen.set(key, copy); urls.set(item.url, copy);
  }
  return [...seen.values()];
}
export function recentAssetEvidence(items: Evidence[], symbol: string, hours: number, now: number): Evidence[] {
  return items.filter(e => {
    const time = Date.parse(e.published_at ?? "");
    return Number.isFinite(time) && time <= now && now - time <= hours * 3600_000 && mentionsAsset(e.title + " " + e.excerpt, symbol);
  }).sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!));
}
export async function searchNews(input: { symbol: string; question?: string; hours?: number; web?: boolean }, sources: FeedSource[], now = Date.now()): Promise<NewsResult> {
  const symbol = normalizeSymbol(input.symbol);
  const hours = Math.min(168, Math.max(1, input.hours ?? 36));
  const health: SourceHealth[] = [];
  const allowed = new Set(sources.flatMap(s => { try { return [publicUrl(s.url).hostname]; } catch { return []; } }));
  // New custom hosts require explicit runtime and manifest network permissions.
  const { RESEARCH_EXTRA_HOSTS = "" } = process.env;
  for (const h of RESEARCH_EXTRA_HOSTS.split(",").map(h => h.trim()).filter(Boolean)) allowed.add(h);
  const lists = await parallelMap(sources.slice(0, 12), 4, async src => {
    try {
      const { body, retrieved } = await cachedFeed(src.url, allowed);
      const items = src.kind === "telegram" ? parseTelegram(body, src, retrieved) : parseFeed(body, src, retrieved);
      health.push({ source: src.name, url: src.url, status: items.length ? "ok" : "empty", count: items.length });
      return items;
    } catch (e) {
      health.push({ source: src.name, url: src.url, status: "unavailable", count: 0, detail: (e as Error).message.slice(0, 150) }); return [];
    }
  });
  const query = `${symbol} ${(ALIASES[symbol] ?? []).slice(0, 1).join(" ")} ${input.question ?? "news events risks"}`.slice(0, 500);
  if (input.web) {
    if (!process.env.TAVILY_API_KEY) health.push({ source: "Tavily web search", url: "https://api.tavily.com/search", status: "not_configured", count: 0, detail: "Ключ не задан; выполнен только поиск по выбранным лентам" });
    else {
      try {
        const data = await safeJson("https://api.tavily.com/search", { method: "POST",
          headers: { Authorization: `Bearer ${process.env.TAVILY_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ query, topic: "news", time_range: hours <= 24 ? "day" : "week", max_results: 10,
            include_answer: false, include_raw_content: false, include_domains: [...new Set(sources.map(s => new URL(s.url).hostname).filter(h => h !== "t.me"))] }) });
        const web = arr(data.results).slice(0, 10).map((r: any) => {
          const known = sources.find(s => { try { return new URL(r.url).hostname === new URL(s.url).hostname; } catch { return false; } });
          if (!known) return null; // Never silently expand the user's trusted source list.
          return evidence(known, r.title, r.content, r.url, r.published_date ?? "", now);
        }).filter((e): e is Evidence => e !== null);
        lists.push(web); health.push({ source: "Tavily web search", url: "https://api.tavily.com/search", status: web.length ? "ok" : "empty", count: web.length });
      } catch { health.push({ source: "Tavily web search", url: "https://api.tavily.com/search", status: "unavailable", count: 0, detail: "Поиск недоступен; проверьте доступ и лимит провайдера" }); }
    }
  }
  const all = deduplicate(lists.flat());
  const filtered = recentAssetEvidence(all, symbol, hours, now);
  const macro = all.filter(e => {
    const t = Date.parse(e.published_at ?? "");
    return Number.isFinite(t) && t <= now && now - t <= hours * 3600_000 &&
      ["federalreserve.gov", "sec.gov", "cbr.ru"].some(h => e.publisher === h || e.publisher.endsWith("." + h));
  }).filter(e => !filtered.some(a => a.id === e.id)).slice(0, 8);
  return { evidence: filtered.slice(0, 25), macro_evidence: macro, sources: health.sort((a, b) => a.source.localeCompare(b.source)), excluded: all.length - filtered.length - macro.length, query };
}
