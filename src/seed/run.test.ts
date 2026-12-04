import { test } from "node:test";
import assert from "node:assert/strict";
import { runSeed, SEED_LABEL, type SeedJira } from "./run.ts";
import type { Config } from "../store/records.ts";
import type { Team } from "../types.ts";
import { seedPlan } from "./plan.ts";

type Issue = { key: string; labels: Set<string>; team: Team | null; cat: string; comments: string[] };

function fake(over: Partial<SeedJira> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const rec = (n: string, ...a: unknown[]) => { (calls[n] ??= []).push(a); };
  const rts = new Set<string>();
  const issues = new Map<string, Issue>(); // by summary
  const byKey = (k: string) => [...issues.values()].find((i) => i.key === k)!;
  let n = 0;
  const jira: SeedJira = {
    isProjectAdmin: async () => true,
    ensureField: async () => "customfield_1",
    ensureFieldOnScreens: async () => {},
    getServiceDeskId: async () => "5",
    listRequestTypes: async () => [...rts],
    createRequestType: async (_sd, name) => { rec("createRT", name); rts.add(name); },
    findSeedIssue: async (_p, s) => issues.get(s)?.key ?? null,
    createRequest: async (_sd, rt, summary) => {
      rec("createReq", rt, summary);
      const key = `D-${++n}`;
      issues.set(summary, { key, labels: new Set(), team: null, cat: "indeterminate", comments: [] });
      return key;
    },
    getSeedIssueState: async (k) => { const i = byKey(k); return { labels: [...i.labels], team: i.team, statusCategory: i.cat }; },
    listCommentBodies: async (k) => byKey(k).comments,
    addLabel: async (k) => { rec("label", k); byKey(k).labels.add(SEED_LABEL); },
    setOwningTeam: async (k, _f, t) => { rec("setTeam", k, t); byKey(k).team = t; },
    resolveIssue: async (k) => { rec("resolve", k); byKey(k).cat = "done"; return true; },
    addPublicComment: async (k, b) => { rec("comment", k, b); byKey(k).comments.push(b); },
    saveConfig: async (c: Config) => { rec("config", c); },
    getFieldMode: async () => "forge",
    ...over,
  };
  return { jira, calls, issues };
}

test("non-admin throws", async () => {
  const { jira } = fake({ isProjectAdmin: async () => false });
  await assert.rejects(runSeed("D", jira), /Project admin required to seed/);
});

test("no service desk throws", async () => {
  const { jira } = fake({ getServiceDeskId: async () => null });
  await assert.rejects(runSeed("D", jira), /Not a JSM service project/);
});

test("second run creates nothing and does no writes", async () => {
  const { jira, calls } = fake();
  const first = await runSeed("D", jira);
  assert.equal(first.created, 3 + 15); // 3 request types + 15 tickets
  const writes = () => ["createRT", "createReq", "label", "setTeam", "resolve", "comment"].map((k) => calls[k]?.length ?? 0);
  const before = writes();
  const second = await runSeed("D", jira);
  assert.equal(second.created, 0);
  assert.equal(second.reused, 15);
  assert.deepEqual(writes(), before);
});

test("open tickets never get setOwningTeam; resolved all do", async () => {
  const { jira, calls, issues } = fake();
  await runSeed("D", jira);
  assert.equal(calls.setTeam.length, 12);
  const teamKeys = calls.setTeam.map((c) => c[0]);
  for (const o of seedPlan().open) assert.ok(!teamKeys.includes(issues.get(o.summary)!.key));
  assert.equal(calls.comment.length, 7);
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

test("(a) existing ticket without label or team is completed, no duplicate", async () => {
  const { jira, calls, issues } = fake();
  const t = seedPlan().resolved[0];
  issues.set(t.summary, { key: "D-99", labels: new Set(), team: null, cat: "done", comments: [] });
  const r = await runSeed("D", jira);
  assert.equal(r.reused, 1);
  assert.equal(r.created, 3 + 14);
  assert.ok(calls.label.some((c) => c[0] === "D-99"));
  assert.deepEqual(calls.setTeam.find((c) => c[0] === "D-99"), ["D-99", t.finalTeam]);
  assert.ok(!(calls.resolve ?? []).some((c) => c[0] === "D-99"));
  assert.equal((calls.createReq as unknown[][]).filter((c) => c[1] === t.summary).length, 0);
  const again = await runSeed("D", jira);
  assert.equal(again.created, 0);
});

test("(b) open ticket with 1 of 2 comments gets only the missing one", async () => {
  const { jira, calls, issues } = fake();
  const o = seedPlan().open[0];
  issues.set(o.summary, { key: "D-98", labels: new Set([SEED_LABEL]), team: null, cat: "indeterminate", comments: [` ${o.comments[0]} `] });
  await runSeed("D", jira);
  const posted = calls.comment.filter((c) => c[0] === "D-98").map((c) => c[1]);
  assert.deepEqual(posted, [o.comments[1]]);
});

test("(c) transition failure warns and remaining tickets still processed", async () => {
  let first = true;
  const { jira, calls } = fake();
  const real = jira.resolveIssue;
  jira.resolveIssue = async (k) => {
    if (first) { first = false; throw new Error("transition issue failed (400): resolution required"); }
    return real(k);
  };
  const r = await runSeed("D", jira);
  assert.equal(r.warnings.filter((w) => /^Could not resolve D-\d+ — .*400/.test(w)).length, 1);
  assert.equal(calls.resolve.length, 11);
  assert.equal(calls.comment.length, 7);
});

test("deadline stops processing tickets with a warning; rerun completes", async () => {
  let t = 0;
  const { jira, issues } = fake({ now: () => t, deadlineMs: 100 });
  const base = jira.createRequest;
  jira.createRequest = async (...a) => { const k = await base(...a); t += 40; return k; };
  const first = await runSeed("D", jira);
  assert.ok(first.warnings.includes("Seed partial — click Seed demo again to continue"));
  assert.ok(issues.size > 0 && issues.size < 15);
  const done = issues.size;
  const second = await runSeed("D", { ...jira, now: undefined, deadlineMs: undefined });
  assert.equal(second.reused, done);
  assert.equal(issues.size, 15);
  assert.ok(!second.warnings.some((w) => /Seed partial/.test(w)));
});
