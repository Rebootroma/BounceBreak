import { test } from "node:test";
import assert from "node:assert/strict";
import { runSeed, type SeedJira } from "./run.ts";
import type { Config } from "../store/records.ts";
import { seedPlan } from "./plan.ts";

function fake(over: Partial<SeedJira> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const rec = (n: string) => (...a: unknown[]) => { (calls[n] ??= []).push(a); };
  const existingRt = new Set<string>();
  const existingIssues = new Map<string, string>();
  let n = 0;
  const jira: SeedJira = {
    isProjectAdmin: async () => true,
    ensureField: async () => "customfield_1",
    ensureFieldOnScreens: async (...a) => { rec("screens")(...a); },
    getServiceDeskId: async () => "5",
    listRequestTypes: async () => [...existingRt],
    createRequestType: async (_sd, name) => { rec("createRT")(name); existingRt.add(name); },
    findSeedIssue: async (s) => existingIssues.get(s) ?? null,
    createRequest: async (_sd, rt, summary) => { rec("createReq")(rt, summary); const k = `D-${++n}`; existingIssues.set(summary, k); return k; },
    addLabel: async (...a) => { rec("label")(...a); },
    setOwningTeam: async (...a) => { rec("setTeam")(...a); },
    resolveIssue: async () => true,
    addPublicComment: async (...a) => { rec("comment")(...a); },
    saveConfig: async (c: Config) => { rec("config")(c); },
    getFieldMode: async () => "forge",
    ...over,
  };
  return { jira, calls };
}

test("non-admin throws", async () => {
  const { jira } = fake({ isProjectAdmin: async () => false });
  await assert.rejects(runSeed("D", jira), /Project admin required to seed/);
});

test("no service desk throws", async () => {
  const { jira } = fake({ getServiceDeskId: async () => null });
  await assert.rejects(runSeed("D", jira), /Not a JSM service project/);
});

test("second run creates nothing", async () => {
  const { jira } = fake();
  const first = await runSeed("D", jira);
  assert.equal(first.created, 3 + 15); // 3 request types + 15 tickets
  const second = await runSeed("D", jira);
  assert.equal(second.created, 0);
  assert.equal(second.reused, 15);
});

test("open tickets never get setOwningTeam; resolved all do", async () => {
  const { jira, calls } = fake();
  await runSeed("D", jira);
  assert.equal(calls.setTeam.length, 12);
  const openSummaries = new Set(seedPlan().open.map((o) => o.summary));
  const teamKeys = calls.setTeam.map((c) => c[0] as string);
  const openIssueKeys = (calls.createReq as unknown[][]).map((c, i) => [c[1] as string, `D-${i + 1}`]).filter(([s]) => openSummaries.has(s)).map(([, k]) => k);
  for (const k of openIssueKeys) assert.ok(!teamKeys.includes(k));
  assert.ok(calls.comment.length >= 6);
  assert.equal(calls.label.length, 15);
});

test("request type refusal warns and continues", async () => {
  const { jira } = fake({ createRequestType: async () => { throw new Error("403"); } });
  const r = await runSeed("D", jira);
  assert.ok(r.warnings.includes("Request types not created — seed uses issue type history"));
  assert.equal(r.warnings.filter((w) => w.startsWith("Request types not created")).length, 1);
  assert.equal(r.created, 15);
});

test("no done transition warns", async () => {
  const { jira } = fake({ resolveIssue: async () => false });
  const r = await runSeed("D", jira);
  assert.equal(r.warnings.filter((w) => /no done transition/.test(w)).length, 12);
});
