import { test } from "node:test";
import assert from "node:assert/strict";
import { hasProjectAdmin } from "./admin";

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
