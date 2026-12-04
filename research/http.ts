import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_BYTES = 2_000_000;
export function publicUrl(raw: string): URL {
  const u = new URL(raw);
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") ||
      isIP(host) || host === "localhost" || !host.includes(".") ||
      /\.(localhost|local|internal|test|invalid)$/.test(host)) throw new Error("Разрешён только публичный HTTPS-адрес");
  return u;
}
function privateAddress(ip: string): boolean {
  if (ip.includes(":")) {
    // Fail closed on IPv6 mapped/translated addresses; public IPv6 is 2000::/3.
    return !/^[23][0-9a-f]{3}:/i.test(ip) || /^200[12]:/i.test(ip);
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && (b === 168 || b === 0)) || (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 198 && (b === 18 || b === 19));
}
/** Fixed/explicit host allowlist, bounded body/time, recheck every redirect. No article crawling. */
export async function safeText(raw: string, allowedHosts: Set<string>, init: RequestInit = {}): Promise<string> {
  let url = publicUrl(raw);
  const signal = AbortSignal.timeout(10_000);
  for (let hop = 0; hop <= 3; hop++) {
    if (!allowedHosts.has(url.hostname)) throw new Error(`Хост ${url.hostname} не разрешён для чтения`);
    const addresses = await Promise.race([
      lookup(url.hostname, { all: true }),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Тайм-аут DNS")), { once: true })),
    ]);
    if (!addresses.length || addresses.some(a => privateAddress(a.address))) throw new Error("Непубличный адрес источника");
    const res = await fetch(url, { ...init, signal, redirect: "manual",
      headers: { "User-Agent": "market-voice-research/1.0", ...init.headers } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location || hop === 3) throw new Error("Слишком много перенаправлений");
      url = publicUrl(new URL(location, url).href);
      continue;
    }
    if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
    if (Number(res.headers.get("content-length")) > MAX_BYTES) { await res.body?.cancel(); throw new Error("Ответ слишком большой"); }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("Пустой ответ");
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength; if (size > MAX_BYTES) throw new Error("Ответ слишком большой");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("Источник недоступен");
}
export async function safeJson(raw: string, init?: RequestInit): Promise<any> {
  return JSON.parse(await safeText(raw, new Set([new URL(raw).hostname]), init));
}
export async function parallelMap<T, R>(items: T[], concurrency: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const result = new Array<R>(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) { const i = next++; if (i >= items.length) return; result[i] = await fn(items[i]!, i); }
  }));
  return result;
}
