import { test } from "node:test";
import assert from "node:assert/strict";
import { browsableIssueKeys, browsableProjectKeys, withRetry, createSeedRequest, hasIssuePermissions, listRequestTypes, mapPlatformComment, mapServiceDeskComment } from "./service";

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

// Fake Jira for browsableIssueKeys: existing issues (key -> id) and the issue IDs the user may browse.
function browseJira(existing: Record<string, number>, granted: number[], fail?: "fetch" | "perm") {
  const fetches: string[][] = [];
  const checks: number[][] = [];
  const call = async (r: unknown, init?: { body?: string }) => {
    const u = urlOf(r);
    const body = JSON.parse(init?.body ?? "{}");
    if (u.includes("/issue/bulkfetch")) {
      if (fail === "fetch") return res(500);
      fetches.push(body.issueIdsOrKeys);
      const issues = body.issueIdsOrKeys.filter((k: string) => k in existing).map((k: string) => ({ id: String(existing[k]), key: k }));
      return res(200, { issues, issueErrors: [] });
    }
    if (u.includes("/permissions/check")) {
      if (fail === "perm") return res(503);
      const ids: number[] = body.projectPermissions[0].issues;
      checks.push(ids);
      return res(200, { projectPermissions: [{ permission: "BROWSE_PROJECTS", projects: [], issues: ids.filter((id) => granted.includes(id)) }] });
    }
    return res(404);
  };
  return { call: call as any, fetches, checks };
}

test("browsableIssueKeys keeps only granted issues; deleted keys drop out", async () => {
  const j = browseJira({ "HD-1": 1, "HD-2": 2, "SEC-1": 3 }, [1, 3]);
  const out = await browsableIssueKeys("u1", ["HD-1", "HD-2", "SEC-1", "HD-404", "HD-1"], j.call);
  assert.deepEqual([...out].sort(), ["HD-1", "SEC-1"]);
  assert.deepEqual(j.fetches, [["HD-1", "HD-2", "SEC-1", "HD-404"]]);
  assert.deepEqual(j.checks, [[1, 2, 3]]);
});

test("browsableIssueKeys batches by 100", async () => {
  const keys = Array.from({ length: 250 }, (_, i) => `HD-${i + 1}`);
  const existing = Object.fromEntries(keys.map((k, i) => [k, i + 1]));
  const j = browseJira(existing, keys.map((_, i) => i + 1));
  const out = await browsableIssueKeys("u1", keys, j.call);
  assert.equal(out.size, 250);
  assert.deepEqual(j.fetches.map((b) => b.length), [100, 100, 50]);
  assert.deepEqual(j.checks.map((b) => b.length), [100, 100, 50]);
});

test("browsableIssueKeys fails closed", async () => {
  assert.equal((await browsableIssueKeys("", ["HD-1"], browseJira({ "HD-1": 1 }, [1]).call)).size, 0);
  assert.equal((await browsableIssueKeys("u1", [], browseJira({}, []).call)).size, 0);
  assert.equal((await browsableIssueKeys("u1", ["HD-1"], browseJira({ "HD-1": 1 }, [1], "fetch").call)).size, 0);
  assert.equal((await browsableIssueKeys("u1", ["HD-1"], browseJira({ "HD-1": 1 }, [1], "perm").call)).size, 0);
  // A later batch failing hides only that batch (the first 100 stay).
  const keys = Array.from({ length: 150 }, (_, i) => `HD-${i + 1}`);
  let n = 0;
  const flaky = async (r: unknown, init?: { body?: string }) => {
    if (urlOf(r).includes("/issue/bulkfetch") && ++n === 2) throw new Error("network");
    return browseJira(Object.fromEntries(keys.map((k, i) => [k, i + 1])), keys.map((_, i) => i + 1)).call(r, init);
  };
  assert.equal((await browsableIssueKeys("u1", keys, flaky as any)).size, 100);
});

// ---- One failure must not empty the whole answer ----

test("withRetry retries once on 429 or 5xx, not on 4xx", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => { waits.push(ms); };
  const seq = (statuses: number[]) => { let i = 0; return (async () => res(statuses[Math.min(i++, statuses.length - 1)])) as any; };
  assert.equal((await withRetry(seq([429, 200]), wait)({} as any)).status, 200);
  assert.equal((await withRetry(seq([503, 200]), wait)({} as any)).status, 200);
  assert.equal((await withRetry(seq([429, 429, 200]), wait)({} as any)).status, 429);
  assert.equal((await withRetry(seq([404, 200]), wait)({} as any)).status, 404);
  assert.deepEqual(waits, [500, 500, 500]);
});

test("browsableProjectKeys: one project failing (e.g. 429) skips only that project", async () => {
  const call = (async (r: unknown, init?: { body?: string }) => {
    const u = urlOf(r);
    if (u.includes("/permissions/check")) {
      const ids: number[] = JSON.parse(init!.body!).projectPermissions[0].projects;
      return res(200, { projectPermissions: [{ permission: "BROWSE_PROJECTS", projects: ids, issues: [] }] });
    }
    if (u.includes("/project/BUSY")) return res(429);
    if (u.includes("/project/BOOM")) throw new Error("network");
    if (u.includes("/project/HD")) return res(200, { id: "10" });
    if (u.includes("/project/ITS")) return res(200, { id: "20" });
    return res(404);
  }) as any;
  const out = await browsableProjectKeys("u1", ["HD", "BUSY", "BOOM", "ITS", "GONE"], call);
  assert.deepEqual([...out].sort(), ["HD", "ITS"]);
});

test("browsableIssueKeys: a failing batch hides only that batch", async () => {
  const existing: Record<string, number> = {};
  const keys = Array.from({ length: 150 }, (_, i) => `HD-${i + 1}`);
  keys.forEach((k, i) => { existing[k] = i + 1; });
  let fetchCalls = 0;
  const base = browseJira(existing, keys.map((_, i) => i + 1));
  const call = (async (r: unknown, init?: { body?: string }) => {
    if (urlOf(r).includes("/issue/bulkfetch") && ++fetchCalls === 1) return res(500);
    return base.call(r, init);
  }) as any;
  const out = await browsableIssueKeys("u1", keys, call);
  assert.equal(out.size, 50);
  assert.ok(out.has("HD-150"));
  assert.ok(!out.has("HD-1"));
});
