import { test } from "node:test";
import assert from "node:assert/strict";
import { createSeedRequest, hasIssuePermissions, listRequestTypes, mapPlatformComment, mapServiceDeskComment } from "./service";

type Call = { url: string; body: any };
const res = (status: number, json: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => json,
  text: async () => JSON.stringify(json),
});
const urlOf = (r: unknown) => JSON.stringify(r);

test("createSeedRequest sends raiseOnBehalfOf and returns the key", async () => {
  const calls: Call[] = [];
  const key = await createSeedRequest("5", "9", "s", "d", "acct-1", async (r, init) => {
    calls.push({ url: urlOf(r), body: JSON.parse(init!.body!) });
    return res(201, { issueKey: "D-1" });
  });
  assert.equal(key, "D-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.raiseOnBehalfOf, "acct-1");
});

test("createSeedRequest retries once without raiseOnBehalfOf on a 4xx", async () => {
  const bodies: any[] = [];
  const key = await createSeedRequest("5", "9", "s", "d", "acct-1", async (_r, init) => {
    const body = JSON.parse(init!.body!);
    bodies.push(body);
    return body.raiseOnBehalfOf ? res(403, { error: "not allowed" }) : res(201, { issueKey: "D-2" });
  });
  assert.equal(key, "D-2");
  assert.equal(bodies.length, 2);
  assert.ok(!("raiseOnBehalfOf" in bodies[1]));
});

test("createSeedRequest does not retry on 5xx, nor without raiseOnBehalfOf", async () => {
  let n = 0;
  await assert.rejects(createSeedRequest("5", "9", "s", "d", "acct-1", async () => { n++; return res(503); }), /create request failed \(503\)/);
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(createSeedRequest("5", "9", "s", "d", undefined, async () => { n++; return res(400); }), /400/);
  assert.equal(n, 1);
});

test("listRequestTypes counts lookup failures, not unseedable types", async () => {
  const call = async (r: unknown) => {
    const u = urlOf(r);
    if (u.includes("/requesttype/1/field")) return res(200, { requestTypeFields: [{ fieldId: "summary", required: true }, { fieldId: "description", required: true }] });
    if (u.includes("/requesttype/2/field")) return res(200, { requestTypeFields: [{ fieldId: "summary", required: true }, { fieldId: "customfield_9", required: true }] });
    if (u.includes("/requesttype/3/field")) return res(429);
    if (u.includes("/requesttype/4/field")) throw new Error("network");
    return res(200, { values: [1, 2, 3, 4].map((id) => ({ id, name: `T${id}` })) });
  };
  const out = await listRequestTypes("5", call as any);
  assert.deepEqual(out.types, [{ id: "1", name: "T1" }]);
  assert.equal(out.lookupFailures, 2);
});

test("mapPlatformComment: public only when jsdPublic is exactly true", () => {
  const base = { id: 7, created: "2026-12-01T00:00:00Z", author: { accountId: "a1" }, body: "hi" };
  assert.equal(mapPlatformComment({ ...base, jsdPublic: true }).public, true);
  assert.equal(mapPlatformComment({ ...base, jsdPublic: false }).public, false);
  assert.equal(mapPlatformComment(base).public, false);
  assert.deepEqual(mapPlatformComment({ ...base, jsdPublic: true }), { id: "7", created: "2026-12-01T00:00:00Z", public: true, authorAccountId: "a1", text: "hi" });
  const adf = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "VPN down" }] }] };
  assert.equal(mapPlatformComment({ id: "8", body: adf }).text, "VPN down");
});

test("mapServiceDeskComment: public only when public is exactly true", () => {
  const base = { id: "9", created: { iso8601: "2026-12-01T00:00:00Z" }, body: "hello" };
  assert.equal(mapServiceDeskComment({ ...base, public: true }).public, true);
  assert.equal(mapServiceDeskComment({ ...base, public: false }).public, false);
  assert.equal(mapServiceDeskComment(base).public, false);
  assert.equal(mapServiceDeskComment(base).created, "2026-12-01T00:00:00Z");
});

// Fake Jira for permission checks: issue key -> id, and the issue IDs the permission check grants.
function permJira(opts: { ids?: Record<string, string>; granted?: number[]; permStatus?: number; issueStatus?: number; perms?: string[] }) {
  const bodies: any[] = [];
  const urls: string[] = [];
  const call = async (r: unknown, init?: { body?: string }) => {
    const u = urlOf(r);
    urls.push(u);
    if (u.includes("/permissions/check")) {
      const body = JSON.parse(init!.body!);
      bodies.push(body);
      if (opts.permStatus) return res(opts.permStatus);
      return res(200, {
        globalPermissions: [],
        projectPermissions: (opts.perms ?? body.projectPermissions[0].permissions).map((permission: string) => ({
          permission, projects: [], issues: (opts.granted ?? []).filter((id) => body.projectPermissions[0].issues.includes(id)),
        })),
      });
    }
    if (opts.issueStatus) return res(opts.issueStatus);
    const key = Object.keys(opts.ids ?? {}).find((k) => u.includes(`/issue/${k}?`));
    return key ? res(200, { id: opts.ids![key], key }) : res(404);
  };
  return { call: call as any, bodies, urls };
}

test("hasIssuePermissions checks the issue ID, not the project", async () => {
  const j = permJira({ ids: { "HD-1": "10001" }, granted: [10001] });
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES", "ADD_COMMENTS"], j.call), true);
  assert.deepEqual(j.bodies[0], { accountId: "u1", projectPermissions: [{ permissions: ["EDIT_ISSUES", "ADD_COMMENTS"], issues: [10001] }] });
});

test("hasIssuePermissions: issue missing from the granted list is false", async () => {
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["BROWSE_PROJECTS"], permJira({ ids: { "HD-1": "10001" }, granted: [] }).call), false);
  // One permission granted, the other not.
  const partial = permJira({ ids: { "HD-1": "10001" }, granted: [10001], perms: ["EDIT_ISSUES"] });
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES", "ADD_COMMENTS"], partial.call), false);
});

test("hasIssuePermissions fails closed on errors and missing data", async () => {
  assert.equal(await hasIssuePermissions("HD-1", "", ["EDIT_ISSUES"], permJira({ ids: { "HD-1": "1" }, granted: [1] }).call), false);
  assert.equal(await hasIssuePermissions("HD-1", "u1", [], permJira({ ids: { "HD-1": "1" }, granted: [1] }).call), false);
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES"], permJira({ issueStatus: 404 }).call), false);
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES"], permJira({ ids: { "HD-1": "1" }, permStatus: 500 }).call), false);
  const noId = async (r: unknown) => (urlOf(r).includes("/permissions/check") ? res(200, { projectPermissions: [] }) : res(200, { key: "HD-1" }));
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES"], noId as any), false);
  const boom = async () => { throw new Error("network"); };
  assert.equal(await hasIssuePermissions("HD-1", "u1", ["EDIT_ISSUES"], boom as any), false);
});
