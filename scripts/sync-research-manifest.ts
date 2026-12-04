import { z } from "zod";
import { RESEARCH_TOOLS } from "../research/tools";
import { readFile, writeFile } from "node:fs/promises";
const path = new URL("../voiceos.integration.json", import.meta.url);
const manifest = JSON.parse(await readFile(path, "utf8"));
manifest.version = "2.3.0";
for (const tool of manifest.tools) {
  if (tool.name === "market_brief") tool.description = "One-command market brief with current news, macro context, holdings, live prices and full research reports for up to 3 focus assets. Explain events with source links, trend, liquidity and data gaps. For any sized idea use propose_trade with a report ID and user-approved policy; without these only observation conditions. Use for «что на рынке», «дай сводку», «куда заходить», «точка входа». No orders from the brief.";
  if (tool.name === "get_price") tool.description = "Live Bybit price, 24h/1h range and derivative context. Use for «сколько стоит биткоин». For «почему упал» or a full evaluation call research_asset, not just this ticker tool.";
  if (tool.name === "portfolio_news") tool.description = "Fresh news from the user's sources about their holdings, with source links. Use for «что по моим монетам», «есть новости по портфелю». To evaluate risk or a trade idea use research_asset then propose_trade with approved limits; never invent a size from news alone.";
}
const names = new Set(RESEARCH_TOOLS.map(t => t.name));
manifest.tools = manifest.tools.filter((t: { name: string }) => !names.has(t.name as any));
for (const tool of RESEARCH_TOOLS) {
  const { $schema, ...inputSchema } = z.toJSONSchema(z.object(tool.inputSchema));
  manifest.tools.push({ name: tool.name, title: tool.title, description: tool.description, inputSchema });
}
const domains = manifest.permissions.find((p: any) => p.kind === "network").domains;
for (const host of ["api.tavily.com", "blog.ethereum.org", "bitcoincore.org", "www.federalreserve.gov", "www.sec.gov"]) if (!domains.includes(host)) domains.push(host);
domains.sort();
if (!manifest.auth.fields.some((f: any) => f.key === "TAVILY_API_KEY")) manifest.auth.fields.push({
  key: "TAVILY_API_KEY", label: "Tavily: поиск по сайтам (необязательно)", secret: true, required: false,
  placeholder: "Без ключа доступны выбранные RSS/Atom и Telegram",
});
await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
