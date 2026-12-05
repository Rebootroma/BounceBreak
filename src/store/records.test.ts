import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, type Kv } from "./records";
import type { Hop, Intercept } from "../types";

function fakeKv(): Kv {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) { return m.get(k) as T | undefined; },
    async set(k: string, v: unknown) { m.set(k, v); },
    async setIfAbsent(k: string, v: unknown) { if (m.has(k)) return false; m.set(k, v); return true; },
    async delete(k: string) { m.delete(k); },
    async listByPrefix<T>(p: string) {
      return [...m.entries()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T }));
    },
  };
}

const hop = (id: string, at: string, issueKey = "JSM-1"): Hop =>
  ({ id, issueKey, from: "Network", to: "Desktop", actorAccountId: null, at });
const intercept = (issueKey = "JSM-1"): Intercept => ({
  issueKey, state: "open", proposal: { team: null, keep: false, why: "", evidence: [] },
  createdAt: "2026-01-01T00:00:00Z", rebounces: 0,
});

test("appendHop dedupes by id", async () => {
  const s = createStore(fakeKv());
  assert.equal(await s.appendHop(hop("a", "2026-01-01T00:00:00Z")), true);
  assert.equal(await s.appendHop(hop("a", "2026-01-01T00:00:00Z")), false);
  assert.equal((await s.getHops("JSM-1")).length, 1);
});

test("getHops sorted by at and scoped to issue", async () => {
  const s = createStore(fakeKv());
  await s.appendHop(hop("b", "2026-01-02T00:00:00Z"));
  await s.appendHop(hop("a", "2026-01-01T00:00:00Z"));
  await s.appendHop(hop("c", "2026-01-03T00:00:00Z", "JSM-2"));
  assert.deepEqual((await s.getHops("JSM-1")).map((h) => h.id), ["a", "b"]);
  assert.equal((await s.listAllHops()).length, 3);
});

test("createInterceptIfAbsent true then false", async () => {
  const s = createStore(fakeKv());
  assert.equal(await s.createInterceptIfAbsent(intercept()), true);
  assert.equal(await s.createInterceptIfAbsent(intercept()), false);
  assert.equal((await s.getIntercept("JSM-1"))?.state, "open");
});

test("saveIntercept and listIntercepts", async () => {
  const s = createStore(fakeKv());
  await s.saveIntercept({ ...intercept("JSM-1"), state: "dismissed" });
  await s.saveIntercept(intercept("JSM-2"));
  assert.equal((await s.listIntercepts()).length, 2);
  assert.equal((await s.getIntercept("JSM-1"))?.state, "dismissed");
});

test("config defaults to {} and setConfig merges", async () => {
  const s = createStore(fakeKv());
  assert.deepEqual(await s.getConfig(), {});
  await s.setConfig({ fieldId: "customfield_1" });
  await s.setConfig({ projectKey: "JSM" });
  assert.deepEqual(await s.getConfig(), { fieldId: "customfield_1", projectKey: "JSM" });
});

test("scoped reads use the project prefix with a trailing dash", async () => {
  const s = createStore(fakeKv());
  await s.saveIntercept(intercept("IT-1"));
  await s.saveIntercept(intercept("ITS-1"));
  await s.appendHop(hop("a", "2026-01-01T00:00:00Z", "IT-1"));
  await s.appendHop(hop("b", "2026-01-01T00:00:00Z", "ITS-1"));
  assert.deepEqual((await s.listIntercepts("IT")).map((i) => i.issueKey), ["IT-1"]);
  assert.deepEqual((await s.listAllHops("IT")).map((h) => h.issueKey), ["IT-1"]);
  assert.equal((await s.listIntercepts()).length, 2);
  assert.equal((await s.listAllHops()).length, 2);
});

test("claimDecision is set-if-absent on dec:{issueKey}; releaseDecision frees it", async () => {
  const kv = fakeKv();
  const s = createStore(kv);
  assert.equal(await s.claimDecision("JSM-1", { accountId: "a", at: "t1" }), true);
  assert.equal(await s.claimDecision("JSM-1", { accountId: "b", at: "t2" }), false);
  assert.deepEqual(await kv.get("dec:JSM-1"), { accountId: "a", at: "t1" });
  assert.equal(await s.claimDecision("JSM-2", { accountId: "b", at: "t2" }), true);
  await s.releaseDecision("JSM-1");
  assert.equal(await kv.get("dec:JSM-1"), undefined);
  assert.equal(await s.claimDecision("JSM-1", { accountId: "b", at: "t3" }), true);
  // Claims are not intercept or hop records.
  assert.equal((await s.listIntercepts()).length, 0);
});

test("setIfAbsent returns false on an existing key and keeps the old value", async () => {
  const kv = fakeKv();
  assert.equal(await kv.setIfAbsent("k", 1), true);
  assert.equal(await kv.setIfAbsent("k", 2), false);
  assert.equal(await kv.get("k"), 1);
});
