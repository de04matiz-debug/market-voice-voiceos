import { test, expect } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RESEARCH_TOOLS, registerResearchTools } from "../research/tools";
import manifest from "../voiceos.integration.json";
import { market, news, NOW } from "./fixtures";

test("manifest schemas/descriptions agree with research MCP tools", () => {
  for (const t of RESEARCH_TOOLS) {
    const m = manifest.tools.find(m => m.name === t.name)!;
    expect(m).toBeDefined(); expect(m.description).toBe(t.description);
    const { $schema, ...schema } = z.toJSONSchema(z.object(t.inputSchema));
    expect(m.inputSchema as unknown).toEqual(schema);
  }
});

test("all eight research tools work over MCP, cards <=3 blocks, no execution tool exists in module", async () => {
  const dir = await mkdtemp(join(tmpdir(), "market-mcp-test-"));
  const server = new McpServer({ name: "research-test", version: "1" });
  let access: "read" | "suggest" = "suggest";
  registerResearchTools(server, { sources: async () => [], portfolio: async () => ({ connected: false, account: "demo", total: 0, holdings: [] }),
    market: async s => market(s), news: async () => news(), now: () => NOW }, dir, () => access);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(b); await client.connect(a);
    const tools = await client.listTools(); expect(tools.tools.length).toBe(8); expect(tools.tools.some(t => t.name === "place_order")).toBe(false);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r: any = await client.callTool({ name, arguments: args }); expect(r.isError).not.toBe(true);
      const payload = JSON.parse(r.content[0].text); expect(payload._voiceos_glance.blocks.length).toBeGreaterThanOrEqual(1); expect(payload._voiceos_glance.blocks.length).toBeLessThanOrEqual(3); return payload.data;
    };
    await call("search_market_news", { symbol: "ETH" });
    const r = await call("research_asset", { symbol: "ETH", question: "Почему изменился риск?" });
    await call("get_research", { report_id: r.id });
    await call("screen_assets", { symbols: ["BTC", "ETH"] });
    await call("analyze_portfolio", {});
    await call("review_trades", { trades: [] });
    const p = await call("propose_trade", { report_id: r.id, thesis: "Protocol update with explicit source", evidence_ids: ["primary1"], counterarguments: ["Риск общего рынка"] }); expect(p.execution_allowed).toBe(false);
    await call("compare_exit_rules", { candles: market().candles.slice(-10), signals: [{ entry_time: market().candles.at(-10)!.time, known_at: market().candles.at(-10)!.time - 1 }], stop_pct: 1, target_pct: 2, max_bars: 5, partial_fraction: 0.5, trailing_pct: 1, fee_bps_per_side: 10, slippage_bps_per_side: 5 });
    access = "read";
    const denied: any = await client.callTool({ name: "propose_trade", arguments: { report_id: r.id, thesis: "Protocol update with explicit source", evidence_ids: ["primary1"], counterarguments: ["Риск общего рынка"] } });
    expect(denied.isError).toBe(true);
    const malformed: any = await client.callTool({ name: "research_asset", arguments: { symbol: "ETH", hours: -1 } }); expect(malformed.isError).toBe(true);
  } finally { await client.close(); await server.close(); await rm(dir, { recursive: true, force: true }); }
});
