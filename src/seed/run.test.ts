import { test } from "node:test";
import assert from "node:assert/strict";
import { runSeed, mapRequestTypes, seedableRequestType, isAuthError, pickResolveTransition, pickProgressTransition, SEED_LABEL, type SeedJira } from "./run";
import type { Config } from "../store/records";
import type { Team } from "../types";
import { seedPlan } from "./plan";

type Issue = { key: string; labels: Set<string>; team: Team | null; cat: string; comments: string[] };

function fake(over: Partial<SeedJira> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const rec = (n: string, ...a: unknown[]) => { (calls[n] ??= []).push(a); };
  const rts = [
    { id: "1", name: "Get IT help" }, { id: "8", name: "Report a system problem" }, { id: "9", name: "Report broken hardware" },
    { id: "3", name: "Request a new account" }, { id: "7", name: "Emailed request" },
  ];
  const issues = new Map<string, Issue>(); // by summary
  const byKey = (k: string) => [...issues.values()].find((i) => i.key === k)!;
  let n = 0;
  const jira: SeedJira = {
    isProjectAdmin: async () => true,
    ensureField: async () => "customfield_1",
    ensureFieldOnScreens: async () => {},
    getServiceDeskId: async () => "5",
    listRequestTypes: async () => ({ types: rts, lookupFailures: 0 }),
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
  assert.equal(first.created, 15);
  const writes = () => ["createReq", "label", "setTeam", "resolve", "comment"].map((k) => calls[k]?.length ?? 0);
  const before = writes();
  const second = await runSeed("D", jira);
  assert.equal(second.created, 0);
  assert.equal(second.reused, 15);
  assert.deepEqual(writes(), before);
});

test("open tickets get their starting team; resolved get their final team", async () => {
  const { jira, calls, issues } = fake();
  await runSeed("D", jira);
  assert.equal(calls.setTeam.length, 15);
  for (const o of seedPlan().open) {
    assert.deepEqual(calls.setTeam.find((c) => c[0] === issues.get(o.summary)!.key), [issues.get(o.summary)!.key, o.startTeam]);
  }
  assert.equal(calls.comment.length, 7);
  assert.equal(calls.label.length, 15);
});

test("starting team never matches the team the history favours for that request type", () => {
  const p = seedPlan();
  for (const o of p.open) {
    const counts = new Map<string, number>();
    for (const r of p.resolved.filter((x) => x.requestType === o.requestType)) counts.set(r.finalTeam, (counts.get(r.finalTeam) ?? 0) + 1);
    const winner = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    assert.notEqual(o.startTeam, winner, o.summary);
  }
});

test("re-running never overwrites an open ticket's team a judge changed", async () => {
  const { jira, calls, issues } = fake();
  await runSeed("D", jira);
  const o = seedPlan().open[0];
  issues.get(o.summary)!.team = "Access";
  const before = calls.setTeam.length;
  await runSeed("D", jira);
  assert.equal(calls.setTeam.length, before);
  assert.equal(issues.get(o.summary)!.team, "Access");
});

test("request type lookup failures add a warning; none adds nothing", async () => {
  const bad = fake({ listRequestTypes: async () => ({ types: [{ id: "1", name: "Get IT help" }], lookupFailures: 2 }) });
  const r = await runSeed("D", bad.jira);
  assert.ok(r.warnings.includes("Could not check 2 request type(s) (Jira busy). Click Seed demo again if tickets are missing."));
  const ok = await runSeed("D", fake().jira);
  assert.ok(!ok.warnings.some((w) => /Could not check/.test(w)));
});

test("tickets are created with mapped request type ids", async () => {
  const { jira, calls } = fake();
  await runSeed("D", jira);
  const ids = new Set(calls.createReq.map((c) => c[0]));
  assert.deepEqual([...ids].sort(), ["1", "3", "9"]);
});

test("logical type with nothing left is skipped with one warning", async () => {
  const { jira, calls } = fake({ listRequestTypes: async () => ({ types: [{ id: "1", name: "Get IT help" }, { id: "7", name: "Emailed request" }], lookupFailures: 0 }) });
  const r = await runSeed("D", jira);
  assert.equal(r.warnings.filter((w) => w === "No request type available for Laptop setup").length, 1);
  assert.equal(r.warnings.filter((w) => w === "No request type available for Account unlock").length, 1);
  assert.equal(calls.createReq.length, 6);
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
  assert.equal(r.created, 14);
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

test("tickets are processed concurrently, capped at 4 in flight", async () => {
  let inFlight = 0;
  let max = 0;
  const base = fake();
  const { jira } = fake({
    createRequest: async (sd, rt, summary, d) => {
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return base.jira.createRequest(sd, rt, summary, d);
    },
    findSeedIssue: async (p, s) => base.jira.findSeedIssue(p, s),
    getSeedIssueState: (k, f) => base.jira.getSeedIssueState(k, f),
    listCommentBodies: (k) => base.jira.listCommentBodies(k),
    addLabel: (k) => base.jira.addLabel(k),
    setOwningTeam: (k, f, t) => base.jira.setOwningTeam(k, f, t),
    resolveIssue: (k) => base.jira.resolveIssue(k),
    addPublicComment: (k, b) => base.jira.addPublicComment(k, b),
  });
  const r = await runSeed("D", jira);
  assert.equal(r.created, 15);
  assert.ok(max > 1 && max <= 4, `max in flight ${max}`);
});

test("mapRequestTypes: exact match wins, case-insensitive", () => {
  const m = mapRequestTypes(["VPN access"], [{ id: "1", name: "Get IT help" }, { id: "2", name: "vpn ACCESS" }]);
  assert.equal(m.get("VPN access")?.id, "2");
});

test("mapRequestTypes: keywords, each type used once, email excluded from fallback", () => {
  const existing = [
    { id: "1", name: "Get IT help" }, { id: "7", name: "Emailed request" }, { id: "9", name: "Report broken hardware" },
    { id: "3", name: "Request a new account" },
  ];
  const m = mapRequestTypes(["VPN access", "Laptop setup", "Account unlock"], existing);
  assert.equal(m.get("VPN access")?.id, "1");
  assert.equal(m.get("Laptop setup")?.id, "9");
  assert.equal(m.get("Account unlock")?.id, "3");
  const only = mapRequestTypes(["A", "B"], [{ id: "7", name: "Emailed request" }, { id: "5", name: "Foo" }]);
  assert.equal(only.get("A")?.id, "5");
  assert.equal(only.has("B"), false);
});

test("pickResolveTransition prefers resolve over cancel", () => {
  const d = { statusCategory: { key: "done" } };
  const ts = [
    { id: "1", name: "Cancel request", to: { name: "Canceled", statusCategory: d.statusCategory } },
    { id: "2", name: "Resolve this issue", to: { name: "Resolved", statusCategory: d.statusCategory } },
    { id: "3", name: "Start", to: { name: "In progress", statusCategory: { key: "indeterminate" } } },
  ];
  assert.equal(pickResolveTransition(ts)?.id, "2");
  assert.equal(pickResolveTransition([ts[0], ts[2]]), undefined); // cancel-only: never picked
  assert.equal(pickResolveTransition([ts[2]]), undefined);
});

test("auth errors from a step reject instead of becoming warnings", async () => {
  const { jira } = fake({ addLabel: async () => { throw new Error("Authentication Required"); } });
  await assert.rejects(runSeed("D", jira), /Authentication Required/);
  assert.equal(isAuthError({ code: "NEEDS_AUTHENTICATION" }), true);
  assert.equal(isAuthError(new Error("boom")), false);
});

test("seedableRequestType needs summary and description, nothing else required", () => {
  const f = (fieldId: string, required = false) => ({ fieldId, required });
  assert.equal(seedableRequestType([f("summary", true), f("description")]), true);
  assert.equal(seedableRequestType([f("summary", true), f("description", true)]), true);
  assert.equal(seedableRequestType([f("description")]), false);
  assert.equal(seedableRequestType([f("summary", true)]), false);
  assert.equal(seedableRequestType([f("summary", true), f("description"), f("components", true)]), false);
  assert.equal(seedableRequestType([]), false);
});

test("pickResolveTransition never picks decline/reject/won't-do", () => {
  const done = { statusCategory: { key: "done" } };
  const ts = [
    { id: "1", name: "Decline", to: { name: "Declined", ...done } },
    { id: "2", name: "Reject", to: { name: "Rejected", ...done } },
    { id: "3", name: "Won't do", to: { name: "Won't Do", ...done } },
  ];
  assert.equal(pickResolveTransition(ts), undefined);
});

test("pickProgressTransition takes a non-done, non-cancel step", () => {
  const done = { statusCategory: { key: "done" } };
  const prog = { statusCategory: { key: "indeterminate" } };
  const ts = [
    { id: "1", name: "Cancel", to: { name: "Canceled", ...done } },
    { id: "2", name: "Resolve", to: { name: "Resolved", ...done } },
    { id: "3", name: "Escalate", to: { name: "Escalated", ...prog } },
    { id: "4", name: "Start progress", to: { name: "In progress", ...prog } },
  ];
  assert.equal(pickProgressTransition(ts)?.id, "4");
  assert.equal(pickProgressTransition([ts[0], ts[1], ts[2]])?.id, "3");
  assert.equal(pickProgressTransition([ts[0], ts[1]]), undefined);
  assert.equal(pickProgressTransition(undefined), undefined);
});
