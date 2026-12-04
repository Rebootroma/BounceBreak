import test from "node:test";
import assert from "node:assert/strict";
import { getDashboard, seedProject, type PageDeps } from "./page";
import type { Intercept } from "../types";

const now = new Date("2026-12-04T00:00:00Z");
const proposal = { team: null, keep: false, why: "", evidence: [] };
const icpt = (issueKey: string, extra: Partial<Intercept> = {}): Intercept => ({
  issueKey, state: "prevented", proposal, createdAt: "2026-12-01T00:00:00Z", rebounces: 0, ...extra,
});
const deps = (intercepts: Intercept[]): PageDeps => ({
  store: { listIntercepts: async () => intercepts, listAllHops: async () => [] },
  probeUser: async () => {},
  seed: async () => ({ created: 1, reused: 2, warnings: [] }),
  now: () => now,
});

test("llmOk true with no intercepts", async () => {
  assert.equal((await getDashboard(deps([]))).llmOk, true);
});

test("llmOk false iff most recently decided intercept is verbatim", async () => {
  const older = icpt("H-1", { briefKind: "ai", decidedAt: "2026-12-02T00:00:00Z" });
  const newer = icpt("H-2", { briefKind: "verbatim", decidedAt: "2026-12-03T00:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer]))).llmOk, false);
  const newerAi = icpt("H-3", { briefKind: "ai", decidedAt: "2026-12-03T12:00:00Z" });
  assert.equal((await getDashboard(deps([older, newer, newerAi]))).llmOk, true);
});

test("getDashboard uses last 30 days", async () => {
  const old = icpt("H-1", { createdAt: "2026-10-01T00:00:00Z" });
  const d = await getDashboard(deps([old, icpt("H-2")]));
  assert.equal(d.caught, 1);
});

test("seedProject delegates to seed", async () => {
  assert.deepEqual(await seedProject("HELP", deps([])), { created: 1, reused: 2, warnings: [] });
});

test("seedProject rejects with the auth error from the probe", async () => {
  const d = { ...deps([]), probeUser: async () => { throw new Error("Authentication Required"); } };
  await assert.rejects(seedProject("HELP", d), /Authentication Required/);
});
