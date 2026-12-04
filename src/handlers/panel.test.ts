import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, formatDuration, getPanelState, type PanelDeps } from "./panel.ts";
import { createStore, type Kv } from "../store/records.ts";
import type { Intercept } from "../types.ts";

function fakeKv(): Kv {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) { return m.get(k) as T | undefined; },
    async set(k: string, v: unknown) { m.set(k, v); },
    async listByPrefix<T>(p: string) {
      return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T }));
    },
  };
}

const KEY = "JSM-1";
const hop = (id: string, from: string, to: string, at: string) =>
  ({ id, issueKey: KEY, from, to, actorAccountId: null, at });

async function setup(opts: { keep?: boolean; llm?: "ok" | "fail" } = {}) {
  const store = createStore(fakeKv());
  await store.setConfig({ fieldId: "customfield_10100", fieldMode: "forge" });
  await store.appendHop(hop("c1", "Network", "Desktop", "2026-11-02T00:00:00Z"));
  await store.appendHop(hop("c2", "Desktop", "Identity", "2026-11-02T01:30:00Z"));
  const intercept: Intercept = {
    issueKey: KEY, state: "open", createdAt: "2026-11-02T01:30:00Z", rebounces: 0,
    proposal: { team: "Access", keep: opts.keep ?? false, why: "Access resolved 3 similar", evidence: [] },
  };
  await store.saveIntercept(intercept);
  const calls = { set: [] as unknown[][], posted: [] as unknown[] };
  const jira = {
    async findOwningTeamFieldId() { return "customfield_10100"; },
    async getIssueContext() {
      return {
        requestType: null, issueType: "Task", projectKey: "JSM", resolved: false,
        currentTeam: null, description: "VPN fails with error 809", created: "2026-11-01T00:00:00Z",
      };
    },
    async getComments() { return []; },
    async getAppAccountId() { return "app-1"; },
    async setOwningTeam(...a: unknown[]) { calls.set.push(a); },
    async postInternalComment(...a: unknown[]) { calls.posted.push(a); },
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
  const r = await decide(KEY, { kind: "accept" }, deps);
  assert.deepEqual(calls.set, [[KEY, "customfield_10100", "Access"]]);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.state, "prevented");
  assert.equal(r.routedTo, "Access");
  assert.equal(r.briefKind, "ai");
  assert.equal(r.decidedAt, "2026-12-01T00:00:00.000Z");
  assert.equal((await store.getIntercept(KEY))?.state, "prevented");
});

test("accept with keep does not set owning team", async () => {
  const { deps, calls } = await setup({ keep: true });
  const r = await decide(KEY, { kind: "accept" }, deps);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.state, "prevented");
});

test("pick routes to picked team as prevented-manual", async () => {
  const { deps, calls } = await setup();
  const r = await decide(KEY, { kind: "pick", team: "Identity" }, deps);
  assert.deepEqual(calls.set, [[KEY, "customfield_10100", "Identity"]]);
  assert.equal(r.state, "prevented-manual");
  assert.equal(r.routedTo, "Identity");
});

test("dismiss posts nothing", async () => {
  const { deps, calls } = await setup();
  const r = await decide(KEY, { kind: "dismiss" }, deps);
  assert.equal(r.state, "dismissed");
  assert.ok(r.decidedAt);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
});

test("second decide throws Already decided", async () => {
  const { deps } = await setup();
  await decide(KEY, { kind: "accept" }, deps);
  await assert.rejects(decide(KEY, { kind: "dismiss" }, deps), /Already decided/);
});

test("LLM failure still posts brief with verbatim kind", async () => {
  const { deps, calls } = await setup({ llm: "fail" });
  const r = await decide(KEY, { kind: "accept" }, deps);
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

test("formatDuration", () => {
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-02T00:45:00Z"), "45 min");
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-02T03:05:00Z"), "3 h 5 min");
  assert.equal(formatDuration("2026-11-02T00:00:00Z", "2026-11-04T12:00:00Z"), "2 d");
});

test("accept with null proposal team throws before any I/O", async () => {
  const { deps, calls, store } = await setup();
  const cur = (await store.getIntercept(KEY))!;
  await store.saveIntercept({ ...cur, proposal: { ...cur.proposal, team: null } });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps), /No team to route to/);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});

test("pick with unknown team throws before any I/O", async () => {
  const { deps, calls, store } = await setup();
  await assert.rejects(decide(KEY, { kind: "pick", team: "Bogus" }, deps), /Unknown team/);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});
