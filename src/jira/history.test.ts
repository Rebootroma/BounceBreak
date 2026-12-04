import { test } from "node:test";
import assert from "node:assert/strict";
import { jqlField, requestTypeName, mapHistoryIssues } from "./history";

const RT = "customfield_10010";
const F = "customfield_10100";
const issue = (key: string, team: unknown, rt?: string) => ({
  key,
  fields: {
    issuetype: { name: "Task" },
    resolutiondate: "2026-11-01T00:00:00Z",
    [F]: team,
    ...(rt ? { [RT]: { requestType: { name: rt } } } : {}),
  },
});

test("maps request type and normalizes string and {value} teams", () => {
  const out = mapHistoryIssues(
    [issue("A-1", " identity ", "VPN access"), issue("A-2", { value: "Network" }, "VPN access")],
    F, RT,
  );
  assert.deepEqual(out.map((o) => [o.requestType, o.finalTeam]), [["VPN access", "Identity"], ["VPN access", "Network"]]);
});

test("skips unknown teams, null requestType when absent", () => {
  const out = mapHistoryIssues([issue("A-3", "Bogus"), issue("A-4", "Access")], F, RT);
  assert.equal(out.length, 1);
  assert.equal(out[0].requestType, null);
  assert.equal(mapHistoryIssues([issue("A-5", "Access", "x")], F, null)[0].requestType, null);
});

test("falls back to statuscategorychangedate when resolutiondate is missing", () => {
  const kept = issue("A-6", "Access");
  delete (kept.fields as Record<string, unknown>).resolutiondate;
  (kept.fields as Record<string, unknown>).statuscategorychangedate = "2026-11-02T00:00:00Z";
  const none = issue("A-7", "Access");
  delete (none.fields as Record<string, unknown>).resolutiondate;
  const out = mapHistoryIssues([kept, none], F, RT);
  assert.deepEqual(out.map((o) => [o.issueKey, o.resolvedAt]), [["A-6", "2026-11-02T00:00:00Z"]]);
});

test("jqlField maps custom field ids to cf[] and quotes others", () => {
  assert.equal(jqlField("customfield_10045"), "cf[10045]");
  assert.equal(jqlField("labels"), '"labels"');
});

test("requestTypeName reads requestType.name or returns null", () => {
  assert.equal(requestTypeName({ requestType: { name: "Get IT help" } }), "Get IT help");
  assert.equal(requestTypeName(null), null);
  assert.equal(requestTypeName({}), null);
  assert.equal(requestTypeName({ requestType: { name: 5 } }), null);
});
