import test from "node:test";
import assert from "node:assert/strict";
import { EXCEPTION_BRIEF_HEADER, exceptionBriefMarkdown, LEGACY_EXCEPTION_BRIEF_HEADERS } from "./exception-brief";
import { computeStats } from "./stats";
import type { Hop, Intercept } from "../types";

const range = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") };
const proposal = { team: null, keep: false, why: "", evidence: [] };
const icpt = (issueKey: string, state: Intercept["state"]): Intercept => ({
  issueKey, state, proposal, createdAt: "2026-11-10T00:00:00Z", rebounces: 0,
});
const hop = (id: string, issueKey: string, from: string, to: string, at: string): Hop => ({
  id, issueKey, from, to, actorAccountId: null, at,
});
const win = { days: 30, from: range.from, to: range.to };
const section = (md: string, name: string) => {
  const parts = md.split(/^## /m).slice(1);
  return parts.find((p) => p.startsWith(name)) ?? "";
};

test("prevented and dismissed keys appear under their section", () => {
  const ints = [icpt("H-1", "prevented"), icpt("H-2", "dismissed")];
  const hops = [
    hop("1", "H-1", "Network", "Desktop", "2026-11-10T00:00:00Z"),
    hop("2", "H-1", "Desktop", "Network", "2026-11-10T01:00:00Z"),
    hop("3", "H-2", "Network", "Desktop", "2026-11-11T00:00:00Z"),
  ];
  const md = exceptionBriefMarkdown(computeStats(ints, hops, range), ints, hops, win);
  const pd = section(md, "Routed vs dismissed");
  assert.match(pd, /H-1/);
  assert.match(pd, /H-2/);
  assert.match(section(md, "Handoff chains"), /H-1: Network → Desktop → Network/);
  assert.match(section(md, "Most frequent handoff pair"), /H-1/);
  assert.match(section(md, "Most frequent loop"), /Desktop ↔ Network: 1 loop \(H-1\)/);
});

test("empty input: every section None, counts zero, no other digits", () => {
  const md = exceptionBriefMarkdown(computeStats([], [], range), [], [], win);
  for (const s of ["Summary", "Handoff chains", "Most frequent handoff pair", "Most frequent loop", "Routed vs dismissed"]) {
    assert.match(section(md, s), /None/, s);
  }
  assert.equal(md.replace(/^Window:.*$/m, "").replace(/0/g, "").match(/\d/), null);
});

test("prevented-manual appears under Routed vs dismissed", () => {
  const ints = [icpt("HD-4", "prevented-manual")];
  const md = exceptionBriefMarkdown(computeStats(ints, [], range), ints, [], win);
  assert.match(section(md, "Routed vs dismissed"), /Routed: HD-4/);
});

test("chain uses all hops passed even if first is before the range", () => {
  const ints = [icpt("HD-5", "open")];
  const hops = [
    hop("1", "HD-5", "Network", "Desktop", "2026-10-01T00:00:00Z"),
    hop("2", "HD-5", "Desktop", "Network", "2026-11-10T00:00:00Z"),
  ];
  const md = exceptionBriefMarkdown(computeStats(ints, hops, range), ints, hops, win);
  assert.match(section(md, "Handoff chains"), /HD-5: Network → Desktop → Network/);
});

test("window line states UTC dates in the first lines", () => {
  const md = exceptionBriefMarkdown(computeStats([], [], range), [], [], win);
  assert.equal(md.split("\n")[1], "Window: 2026-11-01 to 2026-12-01 UTC (last 30 days)");
});

test("header and text use handoff wording, not SLA wording", () => {
  assert.equal(EXCEPTION_BRIEF_HEADER, "BounceBreak handoff exception brief");
  assert.deepEqual(LEGACY_EXCEPTION_BRIEF_HEADERS, ["BounceBreak SLA exception brief"]);
  const ints = [icpt("H-1", "prevented")];
  ints[0].rebounces = 1;
  const hops = [
    hop("1", "H-1", "Network", "Desktop", "2026-11-10T00:00:00Z"),
    hop("2", "H-1", "Desktop", "Network", "2026-11-10T00:45:00Z"),
  ];
  const md = exceptionBriefMarkdown(computeStats(ints, hops, range), ints, hops, win);
  assert.equal(md.split("\n")[0], "## BounceBreak handoff exception brief");
  assert.doesNotMatch(md, /SLA|idle/);
  assert.match(section(md, "Handoff chains"), /H-1: Network → Desktop → Network — time between handoffs: 45 min/);
  assert.match(section(md, "Summary"), /- Routed: 1 \(H-1\)/);
  assert.match(section(md, "Summary"), /- Re-bounced after decision: 1 \(H-1\)/);
});
