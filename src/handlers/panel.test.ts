import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, formatDuration, getPanelState, type PanelDeps } from "./panel";
import { createStore, type Kv } from "../store/records";
import type { Intercept, Team } from "../types";

function fakeKv(): Kv {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) { return m.get(k) as T | undefined; },
    async set(k: string, v: unknown) { m.set(k, v); },
    async setIfAbsent(k: string, v: unknown) { if (m.has(k)) return false; m.set(k, v); return true; },
    async listByPrefix<T>(p: string) {
      return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T }));
    },
  };
}

const KEY = "JSM-1";
const ACCT = "acct-1";
const hop = (id: string, from: string, to: string, at: string) =>
  ({ id, issueKey: KEY, from, to, actorAccountId: null, at });

async function setup(opts: { keep?: boolean; llm?: "ok" | "fail"; currentTeam?: Team | null; allowed?: boolean; visible?: (keys: string[]) => Set<string> } = {}) {
  const store = createStore(fakeKv());
  await store.setConfig({ fieldId: "customfield_10100", fieldMode: "forge" });
  await store.appendHop(hop("c1", "Network", "Desktop", "2026-11-02T00:00:00Z"));
  await store.appendHop(hop("c2", "Desktop", "Identity", "2026-11-02T01:30:00Z"));
  const intercept: Intercept = {
    issueKey: KEY, state: "open", createdAt: "2026-11-02T01:30:00Z", rebounces: 0,
    proposal: { team: "Access", keep: opts.keep ?? false, why: "Access resolved 3 similar", evidence: [] },
  };
  await store.saveIntercept(intercept);
  const calls = { set: [] as unknown[][], posted: [] as unknown[], perm: [] as unknown[][] };
  const jira = {
    async hasIssuePermissions(...a: unknown[]) { calls.perm.push(a); return opts.allowed ?? true; },
    async findOwningTeamFieldId() { return "customfield_10100"; },
    async getIssueContext() {
      return {
        requestType: null, issueType: "Task", projectKey: "JSM", resolved: false,
        currentTeam: opts.currentTeam ?? null, description: "VPN fails with error 809", created: "2026-11-01T00:00:00Z",
      };
    },
    async getComments() { return []; },
    async setOwningTeam(...a: unknown[]) { calls.set.push(a); },
    async postInternalComment(...a: unknown[]) { calls.posted.push(a); },
    async browsableIssueKeys(_a: string, keys: string[]) { return opts.visible ? opts.visible(keys) : new Set(keys); },
  };
  const chat = (async () => {
    if (opts.llm === "fail") throw new Error("down");
    return { choices: [{ message: { content: JSON.stringify([{ text: "VPN fails with error 809", sourceId: "description" }]) } }] };
  }) as unknown as PanelDeps["chat"];
  const deps: PanelDeps = { store, jira, chat, now: () => new Date("2026-12-01T00:00:00Z") };
  return { store, deps, calls };
}

test("accept routes to proposed team, posts one comment, state prevented", async () => {
  const { deps, calls, store } = await setup();
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.deepEqual(calls.set, [[KEY, "customfield_10100", "Access"]]);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.state, "prevented");
  assert.equal(r.routedTo, "Access");
  assert.equal(r.briefKind, "ai");
  assert.equal(r.decidedAt, "2026-12-01T00:00:00.000Z");
  assert.equal((await store.getIntercept(KEY))?.state, "prevented");
});

test("accept with keep does not set owning team when already there", async () => {
  const { deps, calls } = await setup({ keep: true, currentTeam: "Access" });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.state, "prevented");
});

test("pick routes to picked team as prevented-manual", async () => {
  const { deps, calls } = await setup();
  const r = await decide(KEY, { kind: "pick", team: "Identity" }, deps, ACCT);
  assert.deepEqual(calls.set, [[KEY, "customfield_10100", "Identity"]]);
  assert.equal(r.state, "prevented-manual");
  assert.equal(r.routedTo, "Identity");
});

test("dismiss posts nothing", async () => {
  const { deps, calls } = await setup();
  const r = await decide(KEY, { kind: "dismiss" }, deps, ACCT);
  assert.equal(r.state, "dismissed");
  assert.ok(r.decidedAt);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
});

test("second decide throws Already decided", async () => {
  const { deps } = await setup();
  await decide(KEY, { kind: "accept" }, deps, ACCT);
  await assert.rejects(decide(KEY, { kind: "dismiss" }, deps, ACCT), /Already decided/);
});

test("LLM failure still posts brief with verbatim kind", async () => {
  const { deps, calls } = await setup({ llm: "fail" });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.briefKind, "verbatim");
});

test("getPanelState returns hops, intercept and teams", async () => {
  const { deps } = await setup();
  const s = await getPanelState(KEY, deps);
  assert.equal(s.hops.length, 2);
  assert.equal(s.intercept?.state, "open");
  assert.deepEqual(s.teams, ["Network", "Desktop", "Identity", "Access"]);
});

const EVIDENCE = [
  { issueKey: "JSM-7", team: "Access", resolvedAt: "2026-10-01T00:00:00Z" },
  { issueKey: "SEC-3", team: "Access", resolvedAt: "2026-10-02T00:00:00Z" },
];

test("getPanelState drops evidence the viewer cannot browse, store unchanged", async () => {
  const { deps, store } = await setup({ visible: (keys) => new Set(keys.filter((k) => k !== "SEC-3")) });
  const cur = (await store.getIntercept(KEY))!;
  await store.saveIntercept({ ...cur, proposal: { ...cur.proposal, evidence: EVIDENCE } });
  const s = await getPanelState(KEY, deps, ACCT);
  assert.deepEqual(s.intercept?.proposal.evidence.map((e) => e.issueKey), ["JSM-7"]);
  assert.equal((await store.getIntercept(KEY))?.proposal.evidence.length, 2);
});

test("getPanelState evidence fails closed without accountId or on a lookup error", async () => {
  const { deps, store } = await setup({ visible: () => { throw new Error("boom"); } });
  const cur = (await store.getIntercept(KEY))!;
  await store.saveIntercept({ ...cur, proposal: { ...cur.proposal, evidence: EVIDENCE } });
  assert.deepEqual((await getPanelState(KEY, deps, ACCT)).intercept?.proposal.evidence, []);
  const open = await setup();
  const c2 = (await open.store.getIntercept(KEY))!;
  await open.store.saveIntercept({ ...c2, proposal: { ...c2.proposal, evidence: EVIDENCE } });
  assert.deepEqual((await getPanelState(KEY, open.deps)).intercept?.proposal.evidence, []);
});

test("formatDuration", () => {
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-02T00:45:00Z"), "45 min");
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-02T03:05:00Z"), "3 h 5 min");
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-04T12:00:00Z"), "2 d");
});

test("accept with null proposal team throws before any I/O", async () => {
  const { deps, calls, store } = await setup();
  const cur = (await store.getIntercept(KEY))!;
  await store.saveIntercept({ ...cur, proposal: { ...cur.proposal, team: null } });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /No team to route to/);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});

test("pick with unknown team throws before any I/O", async () => {
  const { deps, calls, store } = await setup();
  await assert.rejects(decide(KEY, { kind: "pick", team: "Bogus" }, deps, ACCT), /Unknown team/);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});

test("accept after another hop writes the field (stale keep)", async () => {
  const { deps, calls } = await setup({ keep: true, currentTeam: "Network" });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.deepEqual(calls.set, [[KEY, "customfield_10100", "Access"]]);
  assert.equal(r.routedTo, "Access");
});

function briefText(calls: { posted: unknown[] }): string {
  return JSON.stringify(calls.posted[0]);
}

test("brief routing line matches what happened", async () => {
  const kept = await setup({ keep: true, currentTeam: "Access" });
  await decide(KEY, { kind: "accept" }, kept.deps, ACCT);
  assert.match(briefText(kept.calls), /Kept with Access/);
  const moved = await setup({ keep: true, currentTeam: "Network" });
  await decide(KEY, { kind: "accept" }, moved.deps, ACCT);
  assert.match(briefText(moved.calls), /Routed to Access/);
});

test("pick brief names the pick and the differing proposal", async () => {
  const { deps, calls } = await setup();
  await decide(KEY, { kind: "pick", team: "Identity" }, deps, ACCT);
  assert.match(briefText(calls), /Routed to Identity — picked by agent \(proposal was Access: Access resolved 3 similar\)/);
});

test("accept, pick and dismiss refuse without permission or accountId, with no I/O", async () => {
  for (const action of [{ kind: "accept" }, { kind: "pick", team: "Identity" }, { kind: "dismiss" }] as const) {
    const denied = await setup({ allowed: false });
    await assert.rejects(decide(KEY, action, denied.deps, ACCT), /You need Edit and Comment permission on this project\./);
    const anon = await setup();
    await assert.rejects(decide(KEY, action, anon.deps, undefined), /You need Edit and Comment permission/);
    for (const x of [denied, anon]) {
      assert.equal(x.calls.set.length, 0);
      assert.equal(x.calls.posted.length, 0);
      assert.equal((await x.store.getIntercept(KEY))?.state, "open");
    }
    assert.deepEqual(denied.calls.perm[0], [KEY, ACCT, ["EDIT_ISSUES", "ADD_COMMENTS"]]);
  }
});

test("unknown action kind is rejected", async () => {
  const { deps } = await setup();
  await assert.rejects(decide(KEY, { kind: "x" } as never, deps, ACCT), /Unknown action/);
});

test("contextStatus maps intercept state and hop count to a lozenge", async () => {
  const { contextStatus } = await import("./panel");
  const h = (n: number) => Array.from({ length: n }, (_, i) => hop(`s${i}`, "Network", "Desktop", "2026-11-02T00:00:00Z")) as any[];
  const ic = (state: Intercept["state"]) => ({ issueKey: KEY, state, createdAt: "", rebounces: 0, proposal: { team: null, keep: false, why: "", evidence: [] } }) as Intercept;
  const lz = (label: string, type: string) => ({ status: { type: "lozenge", value: { label, type } } });
  assert.deepEqual(contextStatus(h(2), ic("open")), lz("Bounced 2×", "removed"));
  assert.deepEqual(contextStatus(h(2), ic("prevented")), lz("Routed", "success"));
  assert.deepEqual(contextStatus(h(2), ic("prevented-manual")), lz("Routed", "success"));
  assert.deepEqual(contextStatus(h(2), ic("dismissed")), lz("Dismissed", "default"));
  assert.deepEqual(contextStatus(h(1), null), lz("1 hop", "inprogress"));
  assert.deepEqual(contextStatus([], null), {});
});
