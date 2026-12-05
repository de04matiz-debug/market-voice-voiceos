// Проверка без VoiceOS: поднимает server.ts как MCP-сервер, сверяет инструменты с манифестом
// и вызывает каждый. Запуск: bun verify.ts
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const entry = resolve(process.env.VERIFY_SERVER ?? "server.ts");
const manifest = JSON.parse(await readFile(join(dirname(entry), "voiceos.integration.json"), "utf8")) as { tools: { name: string }[] };
const host = process.env.VERIFY_VOICEOS_EXE;
const shim = host && pathToFileURL(join(dirname(host), "resources", "integration-runtime", "node-shim.mjs")).href;
const client = new Client({ name: "verify", version: "1.0.0" });
const dir = process.env.MARKET_VOICE_DIR || (await import("node:os")).tmpdir() + "/market-voice-verify";
let notificationRequests = 0;
client.setRequestHandler(z.object({
  method: z.literal("voiceos/reminders/trigger"),
  params: z.object({ message: z.string().min(1), actions: z.array(z.object({ id: z.string(), label: z.string() })) }),
}), async () => ({ notificationId: `verify-${++notificationRequests}` }));
await client.connect(new StdioClientTransport({
  command: host || process.execPath,
  cwd: dirname(entry),
  args: shim ? ["--experimental-transform-types", "--no-warnings", "--import", shim, entry] : [entry],
  env: {
    ...(process.env as Record<string, string>),
    ...(host ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    MARKET_VOICE_DIR: dir, ACCESS_LEVEL: "suggest", BYBIT_ENV: "demo",
    BYBIT_API_KEY: "", BYBIT_API_SECRET: "", TAVILY_API_KEY: "",
  },
}));

const { tools } = await client.listTools();
const served = tools.map((t) => t.name).sort().join(",");
const declared = manifest.tools.map((t) => t.name).sort().join(",");
if (served !== declared) throw new Error(`инструменты не совпадают: сервер ${served}, манифест ${declared}`);
console.log("✓ инструменты совпадают:", served);

const calls: Array<[string, Record<string, unknown>, boolean?]> = [
  ["setup_sources", { sources: "ForkLog, Financial Times, Bloomberg, РБК, @forklog, Cointelegraph" }],
  ["get_portfolio", {}],
  ["market_brief", {}],
  ["portfolio_news", {}],
  ["watch_portfolio", { minutes: 1 }],
  ["place_order", { symbol: "ETH", side: "Sell", usd: "100" }, true], // уровень «Предлагать» – сделка должна быть отклонена
  ["get_price", { symbol: "биткоин" }],
  ["get_odds", { query: "bitcoin price" }],
  ["search_market_news", { symbol: "ETH" }],
  ["research_asset", { symbol: "ETH" }],
  ["screen_assets", { symbols: ["BTC", "ETH"] }],
  ["analyze_portfolio", {}],
  ["review_trades", { trades: [] }],
];
let failed = 0;
for (const [name, args, mustFail] of calls) {
  const res: any = await client.callTool({ name, arguments: args }, undefined, { timeout: 5 * 60_000 });
  if (mustFail) {
    if (!res.isError) failed++;
    console.log(`${res.isError ? "✓" : "✗"} ${name} отклонён как надо: ${res.content?.[0]?.text}`);
    continue;
  }
  if (res.isError) { failed++; console.log(`✗ ${name} ${JSON.stringify(args)}: ${res.content?.[0]?.text}`); continue; }
  const payload = JSON.parse(res.content[0].text);
  if (name === "watch_portfolio" && payload.news && !(payload.notified && notificationRequests > 0)) {
    failed++;
    console.log("✗ Фоновое наблюдение не передало уведомление тестовому клиенту");
  }
  const blocks = payload._voiceos_glance?.blocks ?? [];
  const ok = blocks.length >= 1 && blocks.length <= 3;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name} ${JSON.stringify(args)}: ${blocks.length} блока`);
  console.log(JSON.stringify(blocks));
}
const report: any = await client.callTool({ name: "research_asset", arguments: { symbol: "ETH" } });
if (!report.isError) {
  const data = JSON.parse(report.content[0].text).data;
  const retrieved: any = await client.callTool({ name: "get_research", arguments: { report_id: data.id } });
  if (retrieved.isError) failed++;
  console.log(`${retrieved.isError ? "✗" : "✓"} get_research`);
  const ids = data.news.evidence.slice(0, 1).map((e: any) => e.id);
  const proposal: any = await client.callTool({ name: "propose_trade", arguments: { report_id: data.id, thesis: "Тестовая гипотеза без торговой команды", evidence_ids: ids.length ? ids : ["missing"], counterarguments: ["Лимиты не утверждены"] } });
  const ok = ids.length ? !proposal.isError && JSON.parse(proposal.content[0].text).data.execution_allowed === false : proposal.isError;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} propose_trade: только анализ`);
} else failed++;
const end = Math.floor(Date.now() / 300_000) * 300_000;
const candles = Array.from({ length: 10 }, (_, i) => ({ time: end - (10 - i) * 300000, open: 100, close: 100, high: 101, low: 99, volume: 100 }));
const compared: any = await client.callTool({ name: "compare_exit_rules", arguments: { candles, signals: [{ entry_time: candles[0]!.time, known_at: candles[0]!.time - 1 }], stop_pct: 2, target_pct: 4, max_bars: 5, partial_fraction: 0.5, trailing_pct: 1, fee_bps_per_side: 10, slippage_bps_per_side: 5 } });
if (compared.isError) failed++;
console.log(`${compared.isError ? "✗" : "✓"} compare_exit_rules`);
await client.close();
process.exit(failed ? 1 : 0);
