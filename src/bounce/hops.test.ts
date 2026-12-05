import test from "node:test";
import assert from "node:assert/strict";
import { extractHop, handoffTitle, hopId, isOwnershipLoop, normalizeTeam } from "./hops";

const issue = { id: "10001", key: "HELP-1", fields: { updated: "2026-12-01T10:00:00.000Z" } };
const ev = (from: string | null, to: string | null, extra: object = {}) => ({
  changelog: { id: "cl-1", items: [{ fieldId: "customfield_1", from, to }] },
  issue,
  atlassianId: "acct-1",
  ...extra,
});

test("extractHop returns a Hop for a team change", () => {
  const hop = extractHop(ev("Network", "Desktop"), "customfield_1");
  assert.deepEqual(hop, {
    id: "cl-1", issueKey: "HELP-1", from: "Network", to: "Desktop",
    actorAccountId: "acct-1", at: "2026-12-01T10:00:00.000Z",
  });
});

test("extractHop returns null for non-hops", () => {
  assert.equal(extractHop(ev(null, "Desktop"), "customfield_1"), null);
  assert.equal(extractHop(ev("Network", null), "customfield_1"), null);
  assert.equal(extractHop(ev("network ", "Network"), "customfield_1"), null);
  assert.equal(extractHop(ev("Network", "Desktop", { selfGenerated: true }), "customfield_1"), null);
  assert.equal(extractHop(ev("Network", "Desktop"), "customfield_2"), null);
  assert.equal(extractHop(ev("Network", "Bogus"), "customfield_1"), null);
});

test("hopId uses changelog id, else composite", () => {
  assert.equal(hopId("1", "t", "A", "B", "cl-9"), "cl-9");
  assert.equal(hopId("1", "t", "A", "B"), "1:t:A>B");
});

test("normalizeTeam trims and matches case-insensitively", () => {
  assert.equal(normalizeTeam(" identity "), "Identity");
  assert.equal(normalizeTeam("nope"), null);
  assert.equal(normalizeTeam(null), null);
});

const live = (items: object[], id = "10002") => ({
  changelog: { id, items },
  issue: { id: "10001", key: "HELP-1" },
  atlassianId: "acct-1",
  selfGenerated: false,
});
const F = "customfield_10045";
const base = { field: "Owning team", fieldtype: "custom", fieldId: F };

test("live shape: first set has no from key -> null, no throw", () => {
  assert.equal(extractHop(live([{ ...base, to: "Network" }], "10001"), F), null);
});

test("live shape: from/to only (no fromString/toString), no issue.fields", () => {
  const hop = extractHop(live([{ ...base, from: "Network", to: "Desktop" }], "10002"), F);
  assert.equal(hop?.id, "10002");
  assert.equal(hop?.from, "Network");
  assert.equal(hop?.to, "Desktop");
  const back = extractHop(live([{ ...base, from: "Desktop", to: "Network" }], "10003"), F);
  assert.equal(back?.id, "10003");
  assert.equal(back?.from, "Desktop");
  assert.equal(back?.to, "Network");
});

test("REST shape: fromString/toString only still works", () => {
  const hop = extractHop(live([{ ...base, fromString: "Network", toString: "Identity" }]), F);
  assert.equal(hop?.from, "Network");
  assert.equal(hop?.to, "Identity");
});

test("normalizeTeam tolerates undefined and non-strings", () => {
  assert.equal(normalizeTeam(undefined), null);
  assert.equal(normalizeTeam(5), null);
  assert.equal(normalizeTeam(""), null);
});

const chain = (...teams: string[]) => teams.slice(1).map((to, i) => ({ from: teams[i], to }));

test("isOwnershipLoop: true when the chain returns to a team it had", () => {
  assert.equal(isOwnershipLoop(chain("Network", "Desktop", "Network")), true);
  assert.equal(isOwnershipLoop(chain("Network", "Desktop", "Identity", "Network")), true);
  assert.equal(isOwnershipLoop(chain("Network", "Desktop", "Identity", "Desktop")), true);
  assert.equal(isOwnershipLoop(chain("Network", "Desktop", "Identity")), false);
  assert.equal(isOwnershipLoop([]), false);
});

test("handoffTitle by chain shape", () => {
  assert.equal(handoffTitle(chain("Network", "Desktop", "Network")), "Ownership loop detected");
  assert.equal(handoffTitle(chain("Network", "Desktop", "Identity")), "Multiple handoffs detected");
});
