import test from "node:test";
import assert from "node:assert/strict";
import { extractHop, hopId, normalizeTeam } from "./hops.ts";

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
