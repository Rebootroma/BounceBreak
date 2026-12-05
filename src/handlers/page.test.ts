import test from "node:test";
import assert from "node:assert/strict";
import { getDashboard, seedProject, type PageDeps } from "./page";
import type { Hop, Intercept } from "../types";

const now = new Date("2026-12-04T00:00:00Z");
const proposal = { team: null, keep: false, why: "", evidence: [] };
const icpt = (issueKey: string, extra: Partial<Intercept> = {}): Intercept => ({
  issueKey, state: "prevented", proposal, createdAt: "2026-12-01T00:00:00Z", rebounces: 0, ...extra,
});
const deps = (intercepts: Intercept[], hops: Hop[] = []): PageDeps => ({
  store: {
    listIntercepts: async (p) => (p ? intercepts.filter((i) => i.issueKey.startsWith(`${p}-`)) : intercepts),
    listAllHops: async (p) => hops.filter((h) => !p || h.issueKey.startsWith(`${p}-`)),
  },
  seed: async () => ({ created: 1, reused: 2, warnings: [] }),
  now: () => now,
});

test("llmOk true with no intercepts", async () => {
  assert.equal((await getDashboard(deps([]), "H")).llmOk, true);
});

test("llmOk false iff most recently decided intercept is verbatim", async () => {
  const older = icpt("H-1", { briefKind: "ai", decidedAt: "2026-12-02T00:00:00Z" });
  const newer = icpt("H-2", { briefKind: "verbatim", decidedAt: "2026-12-03T00:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer]), "H")).llmOk, false);
  const newerAi = icpt("H-3", { briefKind: "ai", decidedAt: "2026-12-03T12:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer, newerAi]), "H")).llmOk, true);
});

test("getDashboard uses last 30 days", async () => {
  const old = icpt("H-1", { createdAt: "2026-10-01T00:00:00Z" });
  const d = await getDashboard(deps([old, icpt("H-2")]), "H");
  assert.equal(d.caught, 1);
});

test("seedProject delegates to seed and passes accountId through", async () => {
  const calls: Array<[string, string]> = [];
  const d = { ...deps([]), seed: async (k: string, a: string) => { calls.push([k, a]); return { created: 1, reused: 2, warnings: [] }; } };
  assert.deepEqual(await seedProject("HELP", "acct-1", d), { created: 1, reused: 2, warnings: [] });
  assert.deepEqual(calls, [["HELP", "acct-1"]]);
});

test("getDashboard counts only the current project", async () => {
  const hop = (id: string, issueKey: string): Hop => ({ id, issueKey, from: "Network", to: "Desktop", actorAccountId: null, at: "2026-12-02T00:00:00Z" });
  const ints = [icpt("H-1"), icpt("OTHER-1"), icpt("OTHER-2")];
  const hops = [hop("1", "H-1"), hop("2", "OTHER-1"), hop("3", "OTHER-1")];
  const d = await getDashboard(deps(ints, hops), "H");
  assert.equal(d.caught, 1);
  assert.equal((await getDashboard(deps(ints, hops), "OTHER")).caught, 2);
  assert.equal((await getDashboard(deps(ints, hops), "NONE")).caught, 0);
});
