// Explicit opt-in network smoke. No keys/balances/orders, no AI cost unless --web is set.
import { ResearchService } from "../research/service";
import { join } from "node:path";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const service = new ResearchService({
  sources: async () => [
    { id: "forklog", name: "ForkLog", kind: "rss", url: "https://forklog.com/feed" },
    { id: "coindesk", name: "CoinDesk", kind: "rss", url: "https://www.coindesk.com/arc/outboundfeeds/rss/" },
    { id: "ethereum", name: "Ethereum Blog", kind: "rss", url: "https://blog.ethereum.org/feed.xml", primary: true },
    { id: "bitcoincore", name: "Bitcoin Core", kind: "rss", url: "https://bitcoincore.org/en/rss.xml", primary: true },
    { id: "fed", name: "Federal Reserve", kind: "rss", url: "https://www.federalreserve.gov/feeds/press_all.xml", primary: true },
    { id: "sec", name: "SEC", kind: "rss", url: "https://www.sec.gov/news/pressreleases.rss", primary: true },
  ], portfolio: async () => ({ connected: false, account: "not connected", total: 0, holdings: [] }),
}, await mkdtemp(join(tmpdir(), "market-live-research-")));
const report = await service.research({ symbol: process.argv[2] ?? "ETH", web: process.argv.includes("--web") });
const summary = { generated_at: report.generated_at, report_id: report.id, status: report.status,
  quote_time: report.market?.as_of, technical_valid: report.technical.valid, sources: report.news.sources,
  asset_items: report.news.evidence.length, macro_items: report.news.macro_evidence.length, warnings: report.warnings };
console.log(JSON.stringify(summary, null, 2));
if (process.env.RESEARCH_SMOKE_OUTPUT) await writeFile(process.env.RESEARCH_SMOKE_OUTPUT, JSON.stringify(summary, null, 2) + "\n");
