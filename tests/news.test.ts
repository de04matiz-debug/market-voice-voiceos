import { describe, test, expect } from "bun:test";
import { parseFeed, parseTelegram, normalizeSymbol, mentionsAsset, canonicalUrl, deduplicate, recentAssetEvidence, plainText } from "../research/news";
import { publicUrl, safeText } from "../research/http";
import { news, NOW } from "./fixtures";
const source = { id: "eth", name: "Ethereum", kind: "rss" as const, url: "https://blog.ethereum.org/feed.xml", primary: true };
describe("evidence parsing and identity", () => {
  test("RSS CDATA, publication date, stable evidence id", () => {
    const body = `<rss version="2.0"><channel><item><title><![CDATA[Ethereum &amp; upgrade]]></title><description><![CDATA[<p>A &amp; B</p>]]></description><link>https://blog.ethereum.org/update?utm_source=x</link><pubDate>Fri, 04 Dec 2026 16:00:00 GMT</pubDate></item></channel></rss>`;
    const [e] = parseFeed(body, source, NOW); expect(e!.title).toBe("Ethereum & upgrade"); expect(e!.excerpt).toBe("A & B"); expect(e!.url).toBe("https://blog.ethereum.org/update"); expect(e!.primary).toBe(true); expect(e!.published_at).toBe("2026-12-04T16:00:00.000Z");
  });
  test("Atom alternate link and updated date", () => {
    const body = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Ethereum news</title><link href="https://blog.ethereum.org/a" rel="alternate"/><updated>2026-12-04T16:00:00Z</updated><summary>Excerpt</summary></entry></feed>`;
    expect(parseFeed(body, source, NOW)[0]!.url).toBe("https://blog.ethereum.org/a");
  });
  test("paywall never returns article excerpt", () => {
    const body = `<rss><channel><item><title>Ethereum update</title><description>secret article</description><link>https://example.com/a</link><pubDate>2026-12-04T16:00:00Z</pubDate></item></channel></rss>`;
    const e = parseFeed(body, { ...source, paywall: true }, NOW)[0]!; expect(e.access).toBe("headline"); expect(e.excerpt).toBe("");
  });
  test("Telegram text, original post, date", () => {
    const body = `<div class="tgme_widget_message_wrap"><div data-post="ethnews/123"><div class="tgme_widget_message_text">Ethereum &amp; update</div><time datetime="2026-12-04T16:00:00Z"></time></div></div>`;
    const [e] = parseTelegram(body, { ...source, kind: "telegram", url: "https://t.me/s/ethnews" }, NOW); expect(e!.access).toBe("post"); expect(e!.url).toBe("https://t.me/ethnews/123");
  });
  test("DTD/entity and malformed XML are rejected", () => { expect(() => parseFeed('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///x">]><rss/>', source, NOW)).toThrow(); expect(() => parseFeed("<rss><x></rss>", source, NOW)).toThrow(); });
  test("short ticker uses Unicode word boundaries", () => { expect(mentionsAsset("method and solid", "ETH")).toBe(false); expect(mentionsAsset("ether rises", "ETH")).toBe(true); expect(mentionsAsset("$SOL, grows", "SOL")).toBe(true); expect(mentionsAsset("солана выросла", "SOL")).toBe(true); });
  test("aliases accepted and ambiguous free text rejected", () => { expect(normalizeSymbol("эфир")).toBe("ETH"); expect(normalizeSymbol("BTC/USDT")).toBe("BTC"); expect(() => normalizeSymbol("биткоин или эфир")).toThrow(); });
  test("tracking URLs and repeated headlines deduplicate", () => { const e = news().evidence[0]!; const r = deduplicate([e, { ...e, id: "copy", url: e.url + "?a=2" }]); expect(r.length).toBe(1); expect(r[0]!.duplicate_urls.length).toBe(1); expect(canonicalUrl("https://example.com/a?utm_source=x&x=1#hi")).toBe("https://example.com/a?x=1"); });
  test("no date/future/stale/unrelated stories cannot be fresh evidence", () => {
    const e = news().evidence[0]!;
    const r = recentAssetEvidence([e, { ...e, published_at: null }, { ...e, published_at: new Date(NOW + 1).toISOString() }, { ...e, published_at: new Date(NOW - 40 * 3600000).toISOString() }, { ...e, title: "No relevant news", excerpt: "" }], "ETH", 36, NOW);
    expect(r.length).toBe(1);
  });
  test("HTML scripts are not part of excerpts", () => { expect(plainText('<script>alert(1)</script><p>ETH</p>')).toBe("ETH"); });
});
describe("network boundaries", () => {
  test.each(["http://example.com/", "https://localhost/", "https://127.0.0.1/", "https://[::1]/", "https://user:pass@example.com/", "https://example.com:8080/", "https://a.internal/"])("rejects %s", url => { expect(() => publicUrl(url)).toThrow(); });
  test("an unapproved redirect/host cannot be fetched", async () => { await expect(safeText("https://example.com/", new Set(["forklog.com"]))).rejects.toThrow("не разрешён"); });
});
