import { test } from "node:test";
import assert from "node:assert/strict";
import { seedPlan } from "./plan.ts";

test("12 resolved and 3 open tickets, 3 request types", () => {
  const p = seedPlan();
  assert.equal(p.resolved.length, 12);
  assert.equal(p.open.length, 3);
  assert.deepEqual(p.requestTypes, ["VPN access", "Laptop setup", "Account unlock"]);
});

test("VPN access final teams: Identity 4, Network 1", () => {
  const vpn = seedPlan().resolved.filter((t) => t.requestType === "VPN access");
  assert.equal(vpn.filter((t) => t.finalTeam === "Identity").length, 4);
  assert.equal(vpn.filter((t) => t.finalTeam === "Network").length, 1);
  assert.equal(vpn.length, 5);
});

test("Laptop setup and Account unlock distributions", () => {
  const r = seedPlan().resolved;
  const n = (rt: string, team: string) => r.filter((t) => t.requestType === rt && t.finalTeam === team).length;
  assert.equal(n("Laptop setup", "Desktop"), 3);
  assert.equal(n("Laptop setup", "Access"), 1);
  assert.equal(n("Account unlock", "Access"), 3);
});

test("every summary is prefixed and unique", () => {
  const p = seedPlan();
  const all = [...p.resolved, ...p.open].map((t) => t.summary);
  assert.ok(all.every((s) => s.startsWith("[Demo] ")));
  assert.equal(new Set(all).size, all.length);
});

test("open tickets: one per request type, no team, 2+ comments", () => {
  const p = seedPlan();
  assert.deepEqual(p.open.map((t) => t.requestType).sort(), [...p.requestTypes].sort());
  for (const t of p.open) {
    assert.equal("finalTeam" in t, false);
    assert.ok(t.comments.length >= 2 && t.comments.length <= 3);
    assert.ok(t.description.length > 0);
  }
});
