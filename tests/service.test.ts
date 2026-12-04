import { beforeEach, afterEach, describe, test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ResearchService } from "../research/service";
import { market, news, NOW, policy } from "./fixtures";
import type { ResearchDependencies } from "../research/types";
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "market-research-test-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
function service(overrides: Partial<ResearchDependencies> = {}) {
  return new ResearchService({ sources: async () => [], portfolio: async () => ({ connected: false, account: "demo", total: 0, holdings: [] }),
    market: async symbol => market(symbol), news: async () => news(), now: () => NOW, ...overrides }, dir);
}
const thesis = (report_id: string) => ({ report_id, thesis: "Confirmed protocol update, verify market reaction", evidence_ids: ["primary1"], counterarguments: ["Общий рынок может снижаться"] });
describe("research and proposal separation", () => {
  test("quote fetched after request start is validated at completion", async () => { let calls = 0; const s = service({ now: () => NOW + (calls++ ? 2000 : 0), market: async symbol => ({ ...market(symbol), as_of: new Date(NOW + 1000).toISOString() }) }); expect((await s.research({ symbol: "ETH" })).technical.valid).toBe(true); });
  test("report persists with citations and explicit analysis-only scope", async () => { const s = service(), r = await s.research({ symbol: "ETH" }); expect(r.execution).toBe("analysis_only"); expect((await s.get(r.id)).news.evidence[0]!.url).toContain("ethereum.org"); });
  test("outage returns insufficient data without a fabricated price", async () => { const s = service({ market: async () => { throw new Error("offline"); } }); const r = await s.research({ symbol: "ETH" }); expect(r.status).toBe("insufficient_data"); expect(r.market).toBeNull(); const p = await s.propose(thesis(r.id), "suggest"); expect(p.sizing).toBeNull(); expect(p.execution_allowed).toBe(false); });
  test("no news returns technical-only, not a buy", async () => { const s = service({ news: async () => ({ ...news(), evidence: [] }) }); const r = await s.research({ symbol: "ETH" }); expect(r.status).toBe("technical_only"); expect(r.warnings.join()).toContain("нет свежих"); });
  test("read access refuses proposal", async () => { const s = service(), r = await s.research({ symbol: "ETH" }); await expect(s.propose(thesis(r.id), "read")).rejects.toThrow("Только смотреть"); });
  test("absent policy does not invent a trade size", async () => { const s = service(), r = await s.research({ symbol: "ETH" }), p = await s.propose(thesis(r.id), "suggest"); expect(p.sizing).toBeNull(); expect(p.blockers.join()).toContain("Не переданы согласованные"); });
  test("expired report cannot produce a sized idea", async () => { let now = NOW; const s = service({ now: () => now }), r = await s.research({ symbol: "ETH" }); now += 120001; const p = await s.propose({ ...thesis(r.id), policy: policy() }, "trade"); expect(p.state).toBe("watch"); expect(p.sizing).toBeNull(); });
  test("unknown evidence IDs are rejected", async () => { const s = service(), r = await s.research({ symbol: "ETH" }); await expect(s.propose({ ...thesis(r.id), evidence_ids: ["made-up"] }, "suggest")).rejects.toThrow("неизвестный"); });
  test("headlines are not primary-source confirmation", async () => { const s = service({ news: async () => { const n = news(); n.evidence[0]!.access = "headline"; return n; } }), r = await s.research({ symbol: "ETH" }); const p = await s.propose({ ...thesis(r.id), policy: policy() }, "suggest"); expect(p.blockers.join()).toContain("первоисточника"); expect(p.sizing).toBeNull(); });
  test("a sized draft still cannot execute", async () => { const s = service(), r = await s.research({ symbol: "ETH" }); const risk = policy(); risk.fee_bps_per_side = 5; risk.slippage_bps_per_side = 5; const p = await s.propose({ ...thesis(r.id), policy: risk }, "suggest"); expect(p.state).toBe("draft"); expect(p.sizing!.quantity).toBeGreaterThan(0); expect(p.execution_allowed).toBe(false); });
  test("report path traversal is rejected", async () => { await expect(service().get("../../secret")).rejects.toThrow("Некорректный"); });
});
