// Проверка без VoiceOS: поднимает server.ts как MCP-сервер, сверяет инструменты с манифестом
// и вызывает каждый. Запуск: bun verify.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import manifest from "./voiceos.integration.json";

const client = new Client({ name: "verify", version: "1.0.0" });
const dir = process.env.MARKET_VOICE_DIR || (await import("node:os")).tmpdir() + "/market-voice-verify";
await client.connect(new StdioClientTransport({ command: "bun", args: ["server.ts"], env: { ...(process.env as Record<string, string>), MARKET_VOICE_DIR: dir } }));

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
  const blocks = JSON.parse(res.content[0].text)._voiceos_glance?.blocks ?? [];
  const ok = blocks.length >= 1 && blocks.length <= 3;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name} ${JSON.stringify(args)}: ${blocks.length} блока`);
  console.log(JSON.stringify(blocks));
}
await client.close();
process.exit(failed ? 1 : 0);
