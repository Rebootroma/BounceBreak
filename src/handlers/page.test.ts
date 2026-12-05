import test from "node:test";
import assert from "node:assert/strict";
import { getDashboard, seedProject, type PageDeps } from "./page";
import type { Hop, Intercept } from "../types";

const now = new Date("2026-12-04T00:00:00Z");
const proposal = { team: null, keep: false, why: "", evidence: [] };
const icpt = (issueKey: string, extra: Partial<Intercept> = {}): Intercept => ({
  issueKey, state: "prevented", proposal, createdAt: "2026-12-01T00:00:00Z", rebounces: 0, ...extra,
});
const deps = (intercepts: Intercept[], hops: Hop[] = [], browsableIssueKeys: PageDeps["jira"]["browsableIssueKeys"] = async (_a, k) => new Set(k)): PageDeps => ({
  store: {
    listIntercepts: async (p) => (p ? intercepts.filter((i) => i.issueKey.startsWith(`${p}-`)) : intercepts),
    listAllHops: async (p) => hops.filter((h) => !p || h.issueKey.startsWith(`${p}-`)),
  },
  seed: async () => ({ created: 1, reused: 2, warnings: [] }),
  now: () => now,
  jira: { browsableIssueKeys },
});
const A = "acct-1";

test("llmOk true with no intercepts", async () => {
  assert.equal((await getDashboard(deps([]), "H", A)).llmOk, true);
});

test("llmOk false iff most recently decided intercept is verbatim", async () => {
  const older = icpt("H-1", { briefKind: "ai", decidedAt: "2026-12-02T00:00:00Z" });
  const newer = icpt("H-2", { briefKind: "verbatim", decidedAt: "2026-12-03T00:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer]), "H", A)).llmOk, false);
  const newerAi = icpt("H-3", { briefKind: "ai", decidedAt: "2026-12-03T12:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer, newerAi]), "H", A)).llmOk, true);
});

test("getDashboard uses last 30 days", async () => {
  const old = icpt("H-1", { createdAt: "2026-10-01T00:00:00Z" });
  const d = await getDashboard(deps([old, icpt("H-2")]), "H", A);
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
  const d = await getDashboard(deps(ints, hops), "H", A);
  assert.equal(d.caught, 1);
  assert.equal((await getDashboard(deps(ints, hops), "OTHER", A)).caught, 2);
  assert.equal((await getDashboard(deps(ints, hops), "NONE", A)).caught, 0);
});

test("getDashboard counts and lists only issues the viewer can browse", async () => {
  const hop = (id: string, issueKey: string): Hop => ({ id, issueKey, from: "Network", to: "Desktop", actorAccountId: null, at: "2026-12-02T00:00:00Z" });
  const ints = [icpt("H-1"), icpt("H-2", { state: "open" }), icpt("H-3", { state: "dismissed" })];
  const hops = [hop("1", "H-1"), hop("2", "H-2"), hop("3", "H-2")];
  const asked: string[][] = [];
  const hideH2 = async (_a: string, keys: string[]) => { asked.push(keys); return new Set(keys.filter((k) => k !== "H-2")); };
  const d = await getDashboard(deps(ints, hops, hideH2), "H", A);
  assert.equal(d.caught, 2);
  assert.deepEqual(d.keys.caught.sort(), ["H-1", "H-3"]);
  assert.deepEqual(d.open, []);
  assert.deepEqual(d.worstPair?.issueKeys, ["H-1"]);
  assert.equal(d.worstPair?.count, 1);
  assert.deepEqual(asked, [["H-1", "H-2", "H-3"]]);
});

test("getDashboard fails closed without accountId or on a lookup error", async () => {
  const ints = [icpt("H-1")];
  assert.equal((await getDashboard(deps(ints), "H")).caught, 0);
  const boom = async (): Promise<Set<string>> => { throw new Error("boom"); };
  const d = await getDashboard(deps(ints, [], boom), "H", A);
  assert.equal(d.caught, 0);
  assert.deepEqual(d.keys.caught, []);
});
