import test from "node:test";
import assert from "node:assert/strict";
import { TEAMS } from "../types";

test("TEAMS lists the four routing teams in order", () => {
  assert.deepEqual(TEAMS, ["Network", "Desktop", "Identity", "Access"]);
});
