import test from "node:test";
import assert from "node:assert/strict";
import { closedAgo, proposeOwner } from "./proposal";
import type { HistoryTicket, Hop } from "../types";

const now = new Date("2026-12-04T00:00:00.000Z");
const day = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();
const t = (n: number, team: string, d: number, rt: string | null = "VPN access", it = "Task"): HistoryTicket =>
  ({ issueKey: `H-${n}`, requestType: rt, issueType: it, finalTeam: team, resolvedAt: day(d) });
const base = { requestType: "VPN access", issueType: "Task", hops: [] as Hop[], currentTeam: "Desktop", now };
const SAMPLE = "from the project's 50 latest resolved";

test("Identity wins with 4 of 5", () => {
  const history = [t(1, "Identity", 1), t(2, "Identity", 2), t(3, "Identity", 3), t(4, "Identity", 4), t(5, "Network", 5)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Identity");
  assert.equal(p.keep, false);
  assert.equal(p.why, `Identity resolved 4 of 5 matching "VPN access" tickets (${SAMPLE})`);
  assert.equal(p.evidence.length, 4);
  assert.equal(p.evidenceTotal, 4);
  assert.equal(p.evidence[0].issueKey, "H-1");
});

test("newer ticket outweighs older on count tie, and the why-line says weighting decided it", () => {
  const history = [t(1, "Access", 100), t(2, "Identity", 1)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Identity");
  assert.equal(
    p.why,
    `Identity resolved 1 of 2 matching "VPN access" tickets (${SAMPLE}) — ranked first after weighting recent resolutions; its latest match closed 1 day ago`,
  );
});

test("fewer but newer matches win and the why-line says so", () => {
  const history = [t(1, "Identity", 0), t(2, "Identity", 0), t(3, "Access", 300), t(4, "Access", 310), t(5, "Access", 320)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Identity");
  assert.match(p.why, /^Identity resolved 2 of 5 matching "VPN access" tickets/);
  assert.match(p.why, /ranked first after weighting recent resolutions; its latest match closed today$/);
});

test("clear raw-count winner has no weighting note", () => {
  const history = [t(1, "Identity", 30), t(2, "Identity", 31), t(3, "Access", 1)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Identity");
  assert.doesNotMatch(p.why, /weighting/);
});

test("closedAgo wording", () => {
  assert.equal(closedAgo(0), "today");
  assert.equal(closedAgo(1), "1 day ago");
  assert.equal(closedAgo(12), "12 days ago");
});

test("team the ticket left is excluded", () => {
  const history = [t(1, "Network", 1), t(2, "Network", 2), t(3, "Identity", 3)];
  const hops: Hop[] = [{ id: "x", issueKey: "H-9", from: "Network", to: "Desktop", actorAccountId: null, at: day(0) }];
  const p = proposeOwner({ ...base, history, hops });
  assert.notEqual(p.team, "Network");
  assert.equal(p.team, "Identity");
  assert.equal(p.why, `Identity resolved 1 of 3 matching "VPN access" tickets (${SAMPLE}) (Network skipped: the ticket already left it)`);
});

test("why-line counts all candidates, not just the newest 10; evidence is capped at 5 with the total exposed", () => {
  const history = [
    ...Array.from({ length: 10 }, (_, i) => t(i + 1, "Access", i + 1)),
    ...Array.from({ length: 5 }, (_, i) => t(i + 20, "Identity", 60 + i)),
  ];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Access");
  assert.equal(p.why, `Access resolved 10 of 15 matching "VPN access" tickets (${SAMPLE})`);
  assert.equal(p.evidence.length, 5);
  assert.equal(p.evidenceTotal, 10);
});

test("current team favoured -> keep", () => {
  const history = [t(1, "Desktop", 1), t(2, "Desktop", 2), t(3, "Network", 3)];
  const p = proposeOwner({ ...base, history });
  assert.equal(p.team, "Desktop");
  assert.equal(p.keep, true);
});

test("falls back to issue type and says so", () => {
  const history = [t(1, "Identity", 1, "Other", "Service Request"), t(2, "Identity", 2, null, "Service Request"), t(3, "Access", 3, null, "Service Request"), t(4, "Network", 1, "Other", "Bug")];
  const p = proposeOwner({ ...base, issueType: "Service Request", history });
  assert.equal(p.team, "Identity");
  assert.equal(p.why, `Identity resolved 2 of 3 matching "Service Request" tickets (same issue type; no request-type history; ${SAMPLE})`);
});

test("null requestType goes straight to issue type and says the ticket has none", () => {
  const history = [t(1, "Access", 1, "VPN access", "Task"), t(2, "Access", 2, null, "Task"), t(3, "Network", 1, null, "Bug")];
  const p = proposeOwner({ ...base, requestType: null, history });
  assert.equal(p.why, `Access resolved 2 of 2 matching "Task" tickets (same issue type; the ticket has no request type; ${SAMPLE})`);
});

test("all candidate teams left -> no proposal, pick manually", () => {
  const history = [t(1, "Network", 1), t(2, "Network", 2), t(3, "Access", 3)];
  const hops: Hop[] = [
    { id: "a", issueKey: "H-9", from: "Network", to: "Access", actorAccountId: null, at: day(0) },
    { id: "b", issueKey: "H-9", from: "Access", to: "Desktop", actorAccountId: null, at: day(0) },
  ];
  const p = proposeOwner({ ...base, history, hops });
  assert.equal(p.team, null);
  assert.equal(p.keep, false);
  assert.deepEqual(p.evidence, []);
  assert.equal(p.why, "No eligible team — pick manually (the ticket already left Network, Access)");
});

test("empty history", () => {
  const p = proposeOwner({ ...base, history: [] });
  assert.deepEqual(p, { team: null, keep: false, why: "No history — pick manually", evidence: [] });
});
