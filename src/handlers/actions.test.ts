import test from "node:test";
import assert from "node:assert/strict";
import { listBounces, teamPairStats, getIntercept, createExceptionBrief, type ActionDeps } from "./actions";
import type { Hop, Intercept } from "../types";

const NOW = new Date("2026-12-04T00:00:00Z");
const proposal = { team: "Identity", keep: false, why: "Past tickets went to Identity", evidence: [{ issueKey: "HD-9", team: "Identity", resolvedAt: "2026-11-01T00:00:00Z" }] };
const mk = (issueKey: string, createdAt: string, state: Intercept["state"] = "open"): Intercept => ({ issueKey, state, proposal, createdAt, rebounces: 0 });
const hop = (id: string, issueKey: string, from: string, to: string, at: string): Hop => ({ id, issueKey, from, to, actorAccountId: null, at });

function deps(ints: Intercept[] = [], hops: Hop[] = [], over: Partial<ActionDeps["jira"]> = {}) {
  const calls: string[] = [];
  const d: ActionDeps = {
    store: { listIntercepts: async (p) => (p ? ints.filter((i) => i.issueKey.startsWith(`${p}-`)) : ints), listAllHops: async (p) => (p ? hops.filter((h) => h.issueKey.startsWith(`${p}-`)) : hops), getIntercept: async (k) => ints.find((i) => i.issueKey === k) },
    now: () => NOW,
    jira: {
      postInternalComment: async (k) => { calls.push(`comment:${k}`); },
      hasIssuePermissions: async (k, a, p) => { calls.push(`perm:${k}:${a}:${p.join("+")}`); return true; },
      browsableProjectKeys: async (_a, keys) => new Set(keys),
      browsableIssueKeys: async (_a, keys) => new Set(keys),
      ...over,
    },
  };
  return { d, calls };
}

const data = [
  mk("HD-1", "2026-12-02T00:00:00Z", "prevented"),
  mk("HD-OLD", "2026-10-01T00:00:00Z"),
];
const hops = [
  hop("1", "HD-1", "Network", "Desktop", "2026-12-02T00:00:00Z"),
  hop("2", "HD-1", "Desktop", "Network", "2026-12-02T01:00:00Z"),
];

test("listBounces empty and in-range only", async () => {
  assert.equal(await listBounces({}, deps().d, "u1"), "No bounces in the last 7 days.");
  assert.equal(await listBounces({}, deps(data, hops).d, "u1"), "HD-1: Network → Desktop → Network — routed to the proposed team (proposal accepted)");
});

test("listBounces bad days falls back to default", async () => {
  assert.equal(await listBounces({ days: -3 }, deps().d, "u1"), "No bounces in the last 7 days.");
  assert.equal(await listBounces({ days: 1000 }, deps().d, "u1"), "No bounces in the last 7 days.");
  assert.equal(await listBounces({ days: 14 }, deps().d, "u1"), "No bounces in the last 14 days.");
});

test("teamPairStats renders keys; empty says No data", async () => {
  assert.match(await teamPairStats({}, deps().d, "u1"), /^No data/);
  const out = await teamPairStats({}, deps(data, hops).d, "u1");
  assert.match(out, /Most frequent handoff pair: Desktop ↔ Network: 2 hops \(HD-1\)/);
  assert.match(out, /Most frequent loop: \w+ ↔ \w+: 1 loop \(HD-1\)/);
});

test("getIntercept validates key, handles missing, renders", async () => {
  assert.equal(await getIntercept({ issueKey: "nope" }, deps().d, "u1"), "Invalid issue key.");
  assert.match(await getIntercept({ issueKey: "HD-5" }, deps().d, "u1"), /^No data/);
  const out = await getIntercept({ issueKey: "HD-1" }, deps(data, hops).d, "u1");
  assert.match(out, /Network → Desktop → Network/);
  assert.match(out, /route to Identity — Past tickets went to Identity/);
  assert.match(out, /Evidence: HD-9 \(Identity\)/);
});

test("createExceptionBrief: missing issue key", async () => {
  assert.equal(await createExceptionBrief({}, deps().d, "u1"), "Need an issue key to post the brief.");
  assert.equal(await createExceptionBrief({ issueKey: "  " }, deps().d, "u1"), "Need an issue key to post the brief.");
});

test("createExceptionBrief: posts internal comment", async () => {
  const { d, calls } = deps(data, hops);
  assert.equal(await createExceptionBrief({ issueKey: "HD-1" }, d, "u1"), "Posted brief as internal comment on HD-1.");
  assert.deepEqual(calls, ["perm:HD-1:u1:BROWSE_PROJECTS+ADD_COMMENTS", "comment:HD-1"]);
});

test("createExceptionBrief: invalid issue key", async () => {
  assert.equal(await createExceptionBrief({ issueKey: "x" }, deps().d, "u1"), "Invalid issue key.");
});

test("listBounces uses full chain when first hop is outside the window", async () => {
  const ints = [mk("HD-3", "2026-12-02T00:00:00Z")];
  const hs = [
    hop("1", "HD-3", "Network", "Desktop", "2026-11-01T00:00:00Z"),
    hop("2", "HD-3", "Desktop", "Network", "2026-12-02T00:00:00Z"),
  ];
  assert.equal(await listBounces({}, deps(ints, hs).d, "u1"), "HD-3: Network → Desktop → Network — open");
});

test("createExceptionBrief: refuses without accountId or permission, posts nothing", async () => {
  const msg = "You don't have permission to comment on HD-1.";
  const a = deps(data, hops);
  assert.equal(await createExceptionBrief({ issueKey: "HD-1" }, a.d, undefined), msg);
  assert.deepEqual(a.calls, []);
  const b = deps(data, hops, { hasIssuePermissions: async () => false });
  assert.equal(await createExceptionBrief({ issueKey: "HD-1" }, b.d, "u1"), msg);
  assert.deepEqual(b.calls, []);
  const c = deps(data, hops, { hasIssuePermissions: async () => { throw new Error("boom"); } });
  assert.equal(await createExceptionBrief({ issueKey: "HD-1" }, c.d, "u1"), msg);
});

test("createExceptionBrief: post failure returns the reason", async () => {
  const { d } = deps(data, hops, { postInternalComment: async () => { throw new Error("post internal comment failed (404): nope"); } });
  assert.equal(
    await createExceptionBrief({ issueKey: "HD-1" }, d, "u1"),
    "Could not post the brief to HD-1: post internal comment failed (404): nope",
  );
});

test("createExceptionBrief: posted brief carries its date window", async () => {
  let body = "";
  const { d } = deps(data, hops, { postInternalComment: async (_k, adf) => { body = JSON.stringify(adf); } });
  await createExceptionBrief({ issueKey: "HD-1", days: 30 }, d, "u1");
  assert.match(body, /Window: 2026-11-04 to 2026-12-04 UTC \(last 30 days\)/);
});

const ROUTE_HOPS = [...hops, hop("9", "SEC-1", "Network", "Desktop", "2026-12-02T00:00:00Z"), hop("10", "SEC-1", "Desktop", "Network", "2026-12-02T02:00:00Z")];
const MIXED = [...data, mk("SEC-1", "2026-12-02T00:00:00Z")];
const onlyHd = { browsableProjectKeys: async (_a: string, keys: string[]) => new Set(keys.filter((k) => k === "HD")) };

test("read actions: no accountId means no data", async () => {
  const { d } = deps(data, hops);
  assert.equal(await listBounces({}, d), "No bounces in the last 7 days.");
  assert.match(await teamPairStats({}, d), /^No data/);
  assert.match(await getIntercept({ issueKey: "HD-1" }, d), /^No data/);
});

test("read actions: lookup error fails closed", async () => {
  const { d } = deps(data, hops, { browsableProjectKeys: async () => { throw new Error("boom"); } });
  assert.equal(await listBounces({}, d, "u1"), "No bounces in the last 7 days.");
});

test("listBounces and teamPairStats exclude non-browsable projects", async () => {
  const { d } = deps(MIXED, ROUTE_HOPS, onlyHd);
  const out = await listBounces({}, d, "u1");
  assert.match(out, /HD-1/);
  assert.doesNotMatch(out, /SEC-1/);
  const stats = await teamPairStats({}, d, "u1");
  assert.match(stats, /\(HD-1\)/);
  assert.doesNotMatch(stats, /SEC-1/);
  const none = deps(MIXED, ROUTE_HOPS, { browsableProjectKeys: async () => new Set() });
  assert.equal(await listBounces({}, none.d, "u1"), "No bounces in the last 7 days.");
  assert.match(await teamPairStats({}, none.d, "u1"), /^No data/);
});

test("getIntercept on a non-browsable project answers like not found", async () => {
  const { d } = deps(MIXED, ROUTE_HOPS, onlyHd);
  const missing = await getIntercept({ issueKey: "HD-77" }, d, "u1");
  assert.equal(await getIntercept({ issueKey: "SEC-1" }, d, "u1"), missing.replace("HD-77", "SEC-1"));
  assert.match(await getIntercept({ issueKey: "SEC-1" }, d, "u1"), /^No data: no intercept recorded for SEC-1\.$/);
});

const HIDDEN = [...data, mk("HD-2", "2026-12-02T00:00:00Z")];
const HIDDEN_HOPS = [...hops, hop("5", "HD-2", "Identity", "Access", "2026-12-02T00:00:00Z"), hop("6", "HD-2", "Access", "Identity", "2026-12-02T01:00:00Z"), hop("7", "HD-2", "Identity", "Access", "2026-12-02T02:00:00Z")];
const hideHd2 = { browsableIssueKeys: async (_a: string, keys: string[]) => new Set(keys.filter((k) => k !== "HD-2")) };

test("listBounces and teamPairStats exclude issues the caller cannot browse", async () => {
  const { d } = deps(HIDDEN, HIDDEN_HOPS, hideHd2);
  const out = await listBounces({}, d, "u1");
  assert.match(out, /HD-1/);
  assert.doesNotMatch(out, /HD-2/);
  const stats = await teamPairStats({}, d, "u1");
  assert.doesNotMatch(stats, /HD-2|Access/);
  assert.match(stats, /Most frequent handoff pair: Desktop ↔ Network: 2 hops \(HD-1\)/);
});

test("read actions: issue lookup error fails closed", async () => {
  const { d } = deps(data, hops, { browsableIssueKeys: async () => { throw new Error("boom"); } });
  assert.equal(await listBounces({}, d, "u1"), "No bounces in the last 7 days.");
  assert.match(await teamPairStats({}, d, "u1"), /^No data/);
  assert.equal(await getIntercept({ issueKey: "HD-1" }, d, "u1"), "No data: no intercept recorded for HD-1.");
});

test("getIntercept on a hidden issue answers exactly like an unknown issue", async () => {
  const { d } = deps(HIDDEN, HIDDEN_HOPS, hideHd2);
  assert.equal(await getIntercept({ issueKey: "HD-2" }, d, "u1"), "No data: no intercept recorded for HD-2.");
  const missing = await getIntercept({ issueKey: "HD-77" }, d, "u1");
  assert.equal(await getIntercept({ issueKey: "HD-2" }, d, "u1"), missing.replace("HD-77", "HD-2"));
});

test("getIntercept drops evidence keys the caller cannot browse", async () => {
  const ev = { ...proposal, evidence: [{ issueKey: "HD-9", team: "Identity", resolvedAt: "2026-11-01T00:00:00Z" }, { issueKey: "HD-8", team: "Identity", resolvedAt: "2026-11-01T00:00:00Z" }] };
  const ints = [{ ...mk("HD-1", "2026-12-02T00:00:00Z"), proposal: ev }];
  const some = deps(ints, hops, { browsableIssueKeys: async (_a, keys) => new Set(keys.filter((k) => k !== "HD-9")) });
  const out = await getIntercept({ issueKey: "HD-1" }, some.d, "u1");
  assert.match(out, /Evidence: HD-8 \(Identity\)$/);
  assert.doesNotMatch(out, /HD-9/);
  const none = deps(ints, hops, { browsableIssueKeys: async (_a, keys) => new Set(keys.filter((k) => k === "HD-1")) });
  assert.match(await getIntercept({ issueKey: "HD-1" }, none.d, "u1"), /Evidence: None$/);
});

test("createExceptionBrief content excludes non-browsable projects", async () => {
  let body = "";
  const { d } = deps(MIXED, ROUTE_HOPS, { ...onlyHd, postInternalComment: async (_k, adf) => { body = JSON.stringify(adf); } });
  await createExceptionBrief({ issueKey: "HD-1" }, d, "u1");
  assert.match(body, /HD-1/);
  assert.doesNotMatch(body, /SEC-1/);
});

test("createExceptionBrief uses only the destination issue's project, even when others are browsable", async () => {
  let body = "";
  const projectsAsked: string[][] = [];
  const { d } = deps(MIXED, ROUTE_HOPS, {
    browsableProjectKeys: async (_a, keys) => { projectsAsked.push(keys); return new Set(keys); },
    postInternalComment: async (_k, adf) => { body = JSON.stringify(adf); },
  });
  assert.equal(await createExceptionBrief({ issueKey: "SEC-1" }, d, "u1"), "Posted brief as internal comment on SEC-1.");
  assert.match(body, /SEC-1/);
  assert.doesNotMatch(body, /HD-1/);
  assert.deepEqual(projectsAsked, [["SEC"]]);
  // Same data set, brief on HD: no SEC data.
  await createExceptionBrief({ issueKey: "HD-1" }, d, "u1");
  assert.match(body, /HD-1/);
  assert.doesNotMatch(body, /SEC-1/);
});

test("createExceptionBrief drops issues the caller cannot browse within the project", async () => {
  let body = "";
  const { d } = deps(HIDDEN, HIDDEN_HOPS, { ...hideHd2, postInternalComment: async (_k, adf) => { body = JSON.stringify(adf); } });
  await createExceptionBrief({ issueKey: "HD-1" }, d, "u1");
  assert.match(body, /HD-1/);
  assert.doesNotMatch(body, /HD-2/);
});

test("stateLabel words decisions for people, not stored state names", async () => {
  const { stateLabel } = await import("./actions");
  assert.equal(stateLabel({ state: "prevented", routedTo: "Identity" }), "routed to Identity (proposal accepted)");
  assert.equal(stateLabel({ state: "prevented-manual", routedTo: "Access" }), "routed to Access (team picked by hand)");
  assert.equal(stateLabel({ state: "dismissed" }), "dismissed");
  assert.equal(stateLabel({ state: "open" }), "open");
});
