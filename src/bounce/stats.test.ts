import test from "node:test";
import assert from "node:assert/strict";
import { computeStats, idleMinutes } from "./stats";
import type { Hop, Intercept } from "../types";

const range = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") };
const proposal = { team: null, keep: false, why: "", evidence: [] };
const icpt = (issueKey: string, state: Intercept["state"], extra: Partial<Intercept> = {}): Intercept => ({
  issueKey, state, proposal, createdAt: "2026-11-10T00:00:00Z", rebounces: 0, ...extra,
});
const hop = (id: string, issueKey: string, from: string, to: string, at: string): Hop => ({
  id, issueKey, from, to, actorAccountId: null, at,
});

test("computeStats counts states, worst unordered pair, open list", () => {
  const intercepts = [icpt("H-1", "prevented"), icpt("H-2", "dismissed"), icpt("H-3", "open")];
  const hops = [
    hop("1", "H-1", "Network", "Desktop", "2026-11-10T00:00:00Z"),
    hop("2", "H-1", "Desktop", "Network", "2026-11-10T01:00:00Z"),
    hop("3", "H-2", "Network", "Desktop", "2026-11-11T00:00:00Z"),
    hop("4", "H-2", "Identity", "Access", "2026-11-11T01:00:00Z"),
  ];
  const s = computeStats(intercepts, hops, range);
  assert.equal(s.caught, 3);
  assert.equal(s.prevented, 1);
  assert.equal(s.dismissed, 1);
  assert.deepEqual(s.open, ["H-3"]);
  assert.deepEqual(s.keys, { caught: ["H-1", "H-2", "H-3"], prevented: ["H-1"], dismissed: ["H-2"], rebounced: [] });
  assert.equal(s.worstPair?.a, "Desktop");
  assert.equal(s.worstPair?.b, "Network");
  assert.equal(s.worstPair?.count, 3);
  assert.deepEqual([...(s.worstPair?.issueKeys ?? [])].sort(), ["H-1", "H-2"]);
  assert.deepEqual(s.loopPair, { a: "Desktop", b: "Network", count: 1, issueKeys: ["H-1"] });
});

test("loopPair counts only A -> B -> A on one ticket, not one-off transfers", () => {
  const hops = [
    // Many one-off Identity -> Access transfers: frequent pair, but no loop.
    hop("1", "H-1", "Identity", "Access", "2026-11-10T00:00:00Z"),
    hop("2", "H-2", "Identity", "Access", "2026-11-10T00:00:00Z"),
    hop("3", "H-3", "Identity", "Access", "2026-11-10T00:00:00Z"),
    // Hops stored out of order still form Network -> Desktop -> Network -> Desktop (two loops).
    hop("6", "H-4", "Network", "Desktop", "2026-11-12T02:00:00Z"),
    hop("4", "H-4", "Network", "Desktop", "2026-11-12T00:00:00Z"),
    hop("5", "H-4", "Desktop", "Network", "2026-11-12T01:00:00Z"),
    // A -> B on one ticket and B -> A on another is not a loop.
    hop("7", "H-5", "Desktop", "Identity", "2026-11-13T00:00:00Z"),
    hop("8", "H-6", "Identity", "Desktop", "2026-11-13T01:00:00Z"),
  ];
  const s = computeStats([], hops, range);
  assert.equal(s.worstPair?.a, "Access");
  assert.equal(s.worstPair?.count, 3);
  assert.deepEqual(s.loopPair, { a: "Desktop", b: "Network", count: 2, issueKeys: ["H-4"] });
});

test("loopPair is null without loops", () => {
  const s = computeStats([], [hop("1", "H-1", "Network", "Desktop", "2026-11-10T00:00:00Z")], range);
  assert.equal(s.loopPair, null);
});

test("prevented includes prevented-manual", () => {
  const s = computeStats([icpt("H-1", "prevented"), icpt("H-2", "prevented-manual")], [], range);
  assert.equal(s.prevented, 2);
  assert.deepEqual(s.keys.prevented, ["H-1", "H-2"]);
  assert.equal(s.worstPair, null);
});

test("rebounced counts intercepts with rebounces > 0", () => {
  const s = computeStats([icpt("H-1", "prevented", { rebounces: 2 }), icpt("H-2", "prevented")], [], range);
  assert.equal(s.rebounced, 1);
  assert.deepEqual(s.keys.rebounced, ["H-1"]);
});

test("records outside the range are excluded", () => {
  const intercepts = [icpt("H-1", "open", { createdAt: "2026-10-01T00:00:00Z" }), icpt("H-2", "open")];
  const hops = [hop("1", "H-9", "Network", "Desktop", "2026-10-01T00:00:00Z")];
  const s = computeStats(intercepts, hops, range);
  assert.equal(s.caught, 1);
  assert.deepEqual(s.open, ["H-2"]);
  assert.equal(s.worstPair, null);
});

test("idleMinutes returns gaps between consecutive hops", () => {
  const hops = [
    hop("1", "H-1", "Network", "Desktop", "2026-11-10T00:00:00Z"),
    hop("2", "H-1", "Desktop", "Network", "2026-11-10T00:30:00Z"),
    hop("3", "H-1", "Network", "Desktop", "2026-11-10T02:30:00Z"),
  ];
  assert.deepEqual(idleMinutes(hops), [30, 120]);
  assert.deepEqual(idleMinutes([]), []);
});
