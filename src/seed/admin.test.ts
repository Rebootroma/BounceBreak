import { test } from "node:test";
import assert from "node:assert/strict";
import { grantedIssueIds, hasProjectAdmin, hasProjectPermissions } from "./admin";

const resp = (permission: string, projects: number[]) => ({ projectPermissions: [{ permission, projects }] });

test("hasProjectAdmin: id present under ADMINISTER_PROJECTS", () => {
  assert.equal(hasProjectAdmin(resp("ADMINISTER_PROJECTS", [10, 11]), 11), true);
});

test("hasProjectAdmin: id absent", () => {
  assert.equal(hasProjectAdmin(resp("ADMINISTER_PROJECTS", [10]), 11), false);
});

test("hasProjectAdmin: other permission name", () => {
  assert.equal(hasProjectAdmin(resp("BROWSE_PROJECTS", [11]), 11), false);
});

test("hasProjectAdmin: malformed or empty", () => {
  for (const bad of [null, undefined, "x", 3, {}, { projectPermissions: {} }, { projectPermissions: [null, {}, { permission: "ADMINISTER_PROJECTS" }] }]) {
    assert.equal(hasProjectAdmin(bad, 11), false);
  }
});

const multi = (grants: Record<string, number[]>) => ({
  projectPermissions: Object.entries(grants).map(([permission, projects]) => ({ permission, projects })),
});

test("hasProjectPermissions: every required permission must be granted", () => {
  const need = ["EDIT_ISSUES", "ADD_COMMENTS"];
  assert.equal(hasProjectPermissions(multi({ EDIT_ISSUES: [5], ADD_COMMENTS: [5] }), 5, need), true);
  assert.equal(hasProjectPermissions(multi({ EDIT_ISSUES: [5] }), 5, need), false);
  assert.equal(hasProjectPermissions(multi({ EDIT_ISSUES: [5], ADD_COMMENTS: [6] }), 5, need), false);
  assert.equal(hasProjectPermissions(multi({ EDIT_ISSUES: [5], ADD_COMMENTS: [5] }), 5, []), false);
});

test("hasProjectPermissions: malformed fails closed", () => {
  for (const bad of [null, undefined, "x", {}, { projectPermissions: [null, { permission: "EDIT_ISSUES" }] }]) {
    assert.equal(hasProjectPermissions(bad, 5, ["EDIT_ISSUES"]), false);
  }
});

const issueResp = (grants: Record<string, number[]>) => ({
  projectPermissions: Object.entries(grants).map(([permission, issues]) => ({ permission, projects: [], issues })),
});

test("grantedIssueIds: only issues granted every required permission", () => {
  const need = ["EDIT_ISSUES", "ADD_COMMENTS"];
  assert.deepEqual([...grantedIssueIds(issueResp({ EDIT_ISSUES: [1, 2], ADD_COMMENTS: [2, 3] }), need)], [2]);
  assert.deepEqual([...grantedIssueIds(issueResp({ EDIT_ISSUES: [1] }), need)], []);
  assert.deepEqual([...grantedIssueIds(issueResp({ BROWSE_PROJECTS: [4, 5] }), ["BROWSE_PROJECTS"])], [4, 5]);
  assert.equal(grantedIssueIds(issueResp({ EDIT_ISSUES: [1] }), []).size, 0);
});

test("grantedIssueIds: a project grant alone does not grant the issue", () => {
  const r = { projectPermissions: [{ permission: "BROWSE_PROJECTS", projects: [10], issues: [] }] };
  assert.equal(grantedIssueIds(r, ["BROWSE_PROJECTS"]).size, 0);
});

test("grantedIssueIds: malformed fails closed", () => {
  for (const bad of [null, undefined, "x", {}, { projectPermissions: {} }, { projectPermissions: [null, { permission: "BROWSE_PROJECTS" }, { permission: "BROWSE_PROJECTS", issues: ["1", null] }] }]) {
    assert.equal(grantedIssueIds(bad, ["BROWSE_PROJECTS"]).size, 0);
  }
});
