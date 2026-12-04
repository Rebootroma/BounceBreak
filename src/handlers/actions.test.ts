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
    store: { listIntercepts: async () => ints, listAllHops: async () => hops, getIntercept: async (k) => ints.find((i) => i.issueKey === k) },
    now: () => NOW,
    jira: {
      postInternalComment: async (k) => { calls.push(`comment:${k}`); },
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
  assert.equal(await listBounces({}, deps().d), "No bounces in the last 7 days.");
  assert.equal(await listBounces({}, deps(data, hops).d), "HD-1: Network → Desktop → Network — prevented");
});

test("listBounces bad days falls back to default", async () => {
  assert.equal(await listBounces({ days: -3 }, deps().d), "No bounces in the last 7 days.");
  assert.equal(await listBounces({ days: 1000 }, deps().d), "No bounces in the last 7 days.");
  assert.equal(await listBounces({ days: 14 }, deps().d), "No bounces in the last 14 days.");
});

test("teamPairStats renders keys; empty says No data", async () => {
  assert.match(await teamPairStats({}, deps().d), /^No data/);
  const out = await teamPairStats({}, deps(data, hops).d);
  assert.match(out, /Worst team pair: Desktop ↔ Network: 2 hops \(HD-1\)/);
});

test("getIntercept validates key, handles missing, renders", async () => {
  assert.equal(await getIntercept({ issueKey: "nope" }, deps().d), "Invalid issue key.");
  assert.match(await getIntercept({ issueKey: "HD-5" }, deps().d), /^No data/);
  const out = await getIntercept({ issueKey: "HD-1" }, deps(data, hops).d);
  assert.match(out, /Network → Desktop → Network/);
  assert.match(out, /route to Identity — Past tickets went to Identity/);
  assert.match(out, /Evidence: HD-9 \(Identity\)/);
});

test("createExceptionBrief: missing issue key", async () => {
  assert.equal(await createExceptionBrief({}, deps().d), "Need an issue key to post the brief.");
  assert.equal(await createExceptionBrief({ issueKey: "  " }, deps().d), "Need an issue key to post the brief.");
});

test("createExceptionBrief: posts internal comment", async () => {
  const { d, calls } = deps(data, hops);
  assert.equal(await createExceptionBrief({ issueKey: "HD-1" }, d), "Posted brief as internal comment on HD-1.");
  assert.deepEqual(calls, ["comment:HD-1"]);
});

test("createExceptionBrief: invalid issue key", async () => {
  assert.equal(await createExceptionBrief({ issueKey: "x" }, deps().d), "Invalid issue key.");
});

test("listBounces uses full chain when first hop is outside the window", async () => {
  const ints = [mk("HD-3", "2026-12-02T00:00:00Z")];
  const hs = [
    hop("1", "HD-3", "Network", "Desktop", "2026-11-01T00:00:00Z"),
    hop("2", "HD-3", "Desktop", "Network", "2026-12-02T00:00:00Z"),
  ];
  assert.equal(await listBounces({}, deps(ints, hs).d), "HD-3: Network → Desktop → Network — open");
});
