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
    async delete(k: string) { m.delete(k); },
    async listByPrefix<T>(p: string) {
      return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T }));
    },
  };
}

const KEY = "JSM-1";
const ACCT = "acct-1";
const hop = (id: string, from: string, to: string, at: string) =>
  ({ id, issueKey: KEY, from, to, actorAccountId: null, at });

type SetupOpts = {
  keep?: boolean; llm?: "ok" | "fail"; currentTeam?: Team | null; allowed?: boolean; visible?: (keys: string[]) => Set<string>;
  resolved?: boolean;
  /** How many of the first calls to each Jira operation throw. */
  failContext?: number; failSet?: number; failPosts?: number;
  /** How many of the first posts land in Jira but still throw (reply lost). */
  lostReplies?: number;
  /** A handoff brief is already on the ticket. */
  existingBrief?: boolean;
};

async function setup(opts: SetupOpts = {}) {
  const kv = fakeKv();
  const store = createStore(kv);
  await store.setConfig({ fieldId: "customfield_10100", fieldMode: "forge" });
  await store.appendHop(hop("c1", "Network", "Desktop", "2026-11-02T00:00:00Z"));
  await store.appendHop(hop("c2", "Desktop", "Identity", "2026-11-02T01:30:00Z"));
  const intercept: Intercept = {
    issueKey: KEY, state: "open", createdAt: "2026-11-02T01:30:00Z", rebounces: 0,
    proposal: { team: "Access", keep: opts.keep ?? false, why: "Access resolved 3 similar", evidence: [] },
  };
  await store.saveIntercept(intercept);
  const calls = { comments: (opts.existingBrief ? [{ id: "9", created: "2026-11-30T00:00:00Z", public: false, authorAccountId: "app", text: "BounceBreak handoff brief\nNetwork → Desktop" }] : []) as Array<{ id: string; created: string; public: boolean; authorAccountId: string; text: string }>, set: [] as unknown[][], posted: [] as unknown[], perm: [] as unknown[][], context: 0, setAttempts: 0, postAttempts: 0 };
  const jira = {
    async hasIssuePermissions(...a: unknown[]) { calls.perm.push(a); return opts.allowed ?? true; },
    async findOwningTeamFieldId() { return "customfield_10100"; },
    async getIssueContext() {
      if (++calls.context <= (opts.failContext ?? 0)) throw new Error("get issue failed (503)");
      return {
        requestType: null, issueType: "Task", projectKey: "JSM", resolved: opts.resolved ?? false,
        currentTeam: opts.currentTeam ?? null, description: "VPN fails with error 809", created: "2026-11-01T00:00:00Z",
      };
    },
    async getComments() { return [...calls.comments]; },
    async setOwningTeam(...a: unknown[]) {
      if (++calls.setAttempts <= (opts.failSet ?? 0)) throw new Error("set owning team failed (500)");
      calls.set.push(a);
    },
    async postInternalComment(...a: unknown[]) {
      if (++calls.postAttempts <= (opts.failPosts ?? 0)) throw new Error("post internal comment failed (500)");
      calls.posted.push(a);
      calls.comments.push({ id: `c${calls.postAttempts}`, created: "2026-12-01T00:00:00Z", public: false, authorAccountId: "app", text: "BounceBreak handoff brief" });
      if (calls.postAttempts <= (opts.lostReplies ?? 0)) throw new Error("socket hang up");
    },
    async browsableIssueKeys(_a: string, keys: string[]) { return opts.visible ? opts.visible(keys) : new Set(keys); },
  };
  const chat = (async () => {
    if (opts.llm === "fail") throw new Error("down");
    return { choices: [{ message: { content: JSON.stringify([{ text: "VPN fails with error 809", sourceId: "description" }]) } }] };
  }) as unknown as PanelDeps["chat"];
  const deps: PanelDeps = { store, jira, chat, now: () => new Date("2026-12-01T00:00:00Z") };
  return { store, deps, calls, kv };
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
  assert.deepEqual(contextStatus(h(3), null), lz("3 hops", "inprogress"));
  assert.deepEqual(contextStatus([], ic("open")), lz("Bounced", "removed"));
});

// ---- Decision claim: race, retry and partial success ----

test("two concurrent decides on one open intercept: one field write, one comment", async () => {
  const { deps, calls, store } = await setup();
  const results = await Promise.allSettled([
    decide(KEY, { kind: "accept" }, deps, ACCT),
    decide(KEY, { kind: "pick", team: "Identity" }, deps, "acct-2"),
  ]);
  const ok = results.filter((r) => r.status === "fulfilled");
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.match(String(failed[0].reason), /Already decided/);
  assert.equal(calls.set.length, 1);
  assert.equal(calls.posted.length, 1);
  assert.notEqual((await store.getIntercept(KEY))?.state, "open");
});

test("concurrent accept and dismiss: only one wins", async () => {
  const { deps, calls } = await setup();
  const results = await Promise.allSettled([
    decide(KEY, { kind: "dismiss" }, deps, ACCT),
    decide(KEY, { kind: "accept" }, deps, "acct-2"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(calls.set.length + calls.posted.length === 0 || (calls.set.length === 1 && calls.posted.length === 1));
});

test("a failure before the field write releases the claim, so a retry succeeds", async () => {
  const { deps, calls, store, kv } = await setup({ failContext: 1 });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /get issue failed/);
  assert.equal(await kv.get("dec:JSM-1"), undefined);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
  assert.equal(calls.set.length, 0);
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(r.state, "prevented");
  assert.equal(r.briefPosted, true);
  assert.equal(calls.set.length, 1);
  assert.equal(calls.posted.length, 1);
});

test("a failed field write releases the claim", async () => {
  const { deps, calls, kv } = await setup({ failSet: 1 });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /set owning team failed/);
  assert.equal(await kv.get("dec:JSM-1"), undefined);
  assert.equal(calls.posted.length, 0);
  assert.equal((await decide(KEY, { kind: "accept" }, deps, ACCT)).state, "prevented");
});

test("comment retried once: second attempt succeeds", async () => {
  const { deps, calls } = await setup({ failPosts: 1 });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.postAttempts, 2);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.briefPosted, true);
});

test("comment failing twice after the field write: saved as decided with briefPosted false", async () => {
  const { deps, calls, store, kv } = await setup({ failPosts: 2 });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.postAttempts, 2);
  assert.equal(calls.set.length, 1);
  assert.equal(r.state, "prevented");
  assert.equal(r.briefPosted, false);
  const stored = await store.getIntercept(KEY);
  assert.equal(stored?.state, "prevented");
  assert.equal(stored?.briefPosted, false);
  assert.ok(await kv.get("dec:JSM-1"));
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /Already decided/);
  assert.equal(calls.set.length, 1);
});

test("comment failing twice with no field write (team already right): claim released, error shown", async () => {
  const { deps, calls, store, kv } = await setup({ keep: true, currentTeam: "Access", failPosts: 2 });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /post internal comment failed/);
  assert.equal(calls.set.length, 0);
  assert.equal(await kv.get("dec:JSM-1"), undefined);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});

test("resolved ticket is refused and the claim released", async () => {
  const { deps, calls, store, kv } = await setup({ resolved: true });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /Ticket is already resolved/);
  await assert.rejects(decide(KEY, { kind: "pick", team: "Identity" }, deps, ACCT), /Ticket is already resolved/);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal(await kv.get("dec:JSM-1"), undefined);
  assert.equal((await store.getIntercept(KEY))?.state, "open");
});

test("field write uses the live current team read after the claim", async () => {
  const { deps, calls } = await setup({ currentTeam: "Access" });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.set.length, 0);
  assert.equal(r.routedTo, "Access");
});

test("dismiss takes the claim; a later accept is refused", async () => {
  const { deps, calls, kv } = await setup();
  await decide(KEY, { kind: "dismiss" }, deps, ACCT);
  assert.deepEqual(await kv.get("dec:JSM-1"), { accountId: ACCT, at: "2026-12-01T00:00:00.000Z" });
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /Already decided/);
  assert.equal(calls.set.length + calls.posted.length, 0);
});

test("a held claim blocks a decide even while the record still says open", async () => {
  const { deps, calls, store } = await setup();
  assert.equal(await store.claimDecision(KEY, { accountId: "other", at: "x" }), true);
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /Already decided/);
  assert.equal(calls.set.length + calls.posted.length, 0);
  await store.releaseDecision(KEY);
  assert.equal((await decide(KEY, { kind: "accept" }, deps, ACCT)).state, "prevented");
});

// ---- Recovery: stale claim and lost replies ----

test("lost reply: the comment landed, so it is not posted again", async () => {
  const { deps, calls } = await setup({ lostReplies: 1 });
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(calls.postAttempts, 1);
  assert.equal(calls.posted.length, 1);
  assert.equal(r.briefPosted, true);
});

test("a stale claim on a still-open card is taken over and the decision finishes once", async () => {
  const { deps, calls, store } = await setup({ existingBrief: true, currentTeam: "Access" });
  // An earlier attempt claimed 10 minutes ago, wrote the field and the brief, then failed to save.
  assert.equal(await store.claimDecision(KEY, { accountId: "other", at: "2026-11-30T23:50:00.000Z" }), true);
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(r.state, "prevented");
  assert.equal(r.briefPosted, true);
  assert.equal(calls.set.length, 0);
  assert.equal(calls.posted.length, 0);
  assert.equal((await store.getDecisionClaim(KEY))?.accountId, ACCT);
});

test("a fresh claim on a still-open card is not taken over", async () => {
  const { deps, calls, store } = await setup();
  assert.equal(await store.claimDecision(KEY, { accountId: "other", at: "2026-11-30T23:59:30.000Z" }), true);
  await assert.rejects(decide(KEY, { kind: "accept" }, deps, ACCT), /Already decided/);
  assert.equal(calls.set.length + calls.posted.length, 0);
  assert.equal((await store.getDecisionClaim(KEY))?.accountId, "other");
});

test("a stale claim with no brief yet: takeover writes the field and posts the brief once", async () => {
  const { deps, calls, store } = await setup();
  assert.equal(await store.claimDecision(KEY, { accountId: "other", at: "2026-11-30T23:00:00.000Z" }), true);
  const r = await decide(KEY, { kind: "accept" }, deps, ACCT);
  assert.equal(r.state, "prevented");
  assert.equal(calls.set.length, 1);
  assert.equal(calls.posted.length, 1);
});
