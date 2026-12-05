import test from "node:test";
import assert from "node:assert/strict";
import { proposeOwner } from "./proposal";
import type { HistoryTicket, Hop } from "../types";

const now = new Date("2026-12-04T00:00:00.000Z");
const day = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();
const t = (n: number, team: string, d: number, rt: string | null = "VPN access", it = "Task"): HistoryTicket =>
  ({ issueKey: `H-${n}`, requestType: rt, issueType: it, finalTeam: team, resolvedAt: day(d) });
const base = { requestType: "VPN access", issueType: "Task", hops: [] as Hop[], currentTeam: "Desktop", now };

test("Identity wins with 4 of 5", () => {
  const history = [t(1, "Identity", 1), t(2, "Identity", 2), t(3, "Identity", 3), t(4, "Identity", 4), t(5, "Network", 5)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Identity");
  assert.equal(p.keep, false);
  assert.equal(p.why, 'Identity resolved 4 of last 5 "VPN access"');
  assert.equal(p.evidence.length, 4);
  assert.equal(p.evidence[0].issueKey, "H-1");
});

test("newer ticket outweighs older on count tie", () => {
  const history = [t(1, "Access", 100), t(2, "Identity", 1)];
  assert.equal(proposeOwner({ ...base, history }).team, "Identity");
});

test("team the ticket left is excluded", () => {
  const history = [t(1, "Network", 1), t(2, "Network", 2), t(3, "Identity", 3)];
  const hops: Hop[] = [{ id: "x", issueKey: "H-9", from: "Network", to: "Desktop", actorAccountId: null, at: day(0) }];
  const p = proposeOwner({ ...base, history, hops });
  assert.notEqual(p.team, "Network");
  assert.equal(p.team, "Identity");
  assert.equal(p.why, 'Identity resolved 1 of last 3 "VPN access" (Network skipped: the ticket already left it)');
});

test("why-line counts all candidates, not just the newest 10", () => {
  const history = [
    ...Array.from({ length: 10 }, (_, i) => t(i + 1, "Access", i + 1)),
    ...Array.from({ length: 5 }, (_, i) => t(i + 20, "Identity", 60 + i)),
  ];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Access");
  assert.equal(p.why, 'Access resolved 10 of last 15 "VPN access"');
});

test("current team favoured -> keep", () => {
  const history = [t(1, "Desktop", 1), t(2, "Desktop", 2), t(3, "Network", 3)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Desktop");
  assert.equal(p.keep, true);
});

test("falls back to issue type", () => {
  const history = [t(1, "Identity", 1, "Other", "Service Request"), t(2, "Identity", 2, null, "Service Request"), t(3, "Access", 3, null, "Service Request"), t(4, "Network", 1, "Other", "Bug")];
  const p = proposeOwner({ ...base, issueType: "Service Request", history });
  assert.equal(p.team, "Identity");
  assert.equal(p.why, 'Identity resolved 2 of last 3 "Service Request"');
});

test("null requestType goes straight to issue type", () => {
  const history = [t(1, "Access", 1, "VPN access", "Task"), t(2, "Access", 2, null, "Task"), t(3, "Network", 1, null, "Bug")];
  const p = proposeOwner({ ...base, requestType: null, history });
  assert.equal(p.why, 'Access resolved 2 of last 2 "Task"');
});

test("all candidate teams left -> still picks top team", () => {
  const history = [t(1, "Network", 1), t(2, "Network", 2), t(3, "Access", 3)];
  const hops: Hop[] = [
    { id: "a", issueKey: "H-9", from: "Network", to: "Access", actorAccountId: null, at: day(0) },
    { id: "b", issueKey: "H-9", from: "Access", to: "Desktop", actorAccountId: null, at: day(0) },
  ];
  assert.equal(proposeOwner({ ...base, history, hops }).team, "Network");
});

test("empty history", () => {
  const p = proposeOwner({ ...base, history: [] });
  assert.deepEqual(p, { team: null, keep: false, why: "No history — pick manually", evidence: [] });
});
