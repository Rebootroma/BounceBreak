import { test } from "node:test";
import assert from "node:assert/strict";
import { createSeedRequest, listRequestTypes, mapPlatformComment, mapServiceDeskComment } from "./service";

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
