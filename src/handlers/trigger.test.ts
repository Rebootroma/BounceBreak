import { test } from "node:test";
import assert from "node:assert/strict";
import { handleIssueUpdated } from "./trigger";
import { createStore, type Kv } from "../store/records";
import type { Intercept } from "../types";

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

const FIELD = "customfield_10100";
const now = () => new Date("2026-12-01T00:00:00Z");

function setup(resolved = false) {
  const store = createStore(fakeKv());
  const jira = {
    async findOwningTeamFieldId() { return FIELD; },
    async getIssueContext() {
      return {
        requestType: "Get IT help", issueType: "Task", projectKey: "JSM", resolved,
        currentTeam: null, description: null, created: "2026-11-01T00:00:00Z",
      };
    },
    async searchHistory() { return []; },
  };
  return { store, deps: { store, jira, now } };
}

const ev = (id: string, from: string, to: string, updated: string) => ({
  changelog: { id, items: [{ fieldId: FIELD, from, to }] },
  issue: { id: "10001", key: "JSM-1", fields: { updated } },
});
const e1 = ev("c1", "Network", "Desktop", "2026-11-02T00:00:00Z");
const e2 = ev("c2", "Desktop", "Identity", "2026-11-03T00:00:00Z");
const e3 = ev("c3", "Identity", "Access", "2026-11-04T00:00:00Z");

test("first hop returns hop", async () => {
  const { deps } = setup();
  assert.equal(await handleIssueUpdated(e1, deps), "hop");
});

test("second hop creates open intercept", async () => {
  const { deps, store } = setup();
  await handleIssueUpdated(e1, deps);
  assert.equal(await handleIssueUpdated(e2, deps), "intercept");
  assert.equal((await store.getIntercept("JSM-1"))?.state, "open");
});

test("duplicate delivery is ignored, one intercept", async () => {
  const { deps, store } = setup();
  await handleIssueUpdated(e1, deps);
  await handleIssueUpdated(e2, deps);
  assert.equal(await handleIssueUpdated(e2, deps), "ignored");
  assert.equal((await store.listIntercepts()).length, 1);
});

test("hop after dismissed intercept returns hop, no new intercept", async () => {
  const { deps, store } = setup();
  await handleIssueUpdated(e1, deps);
  await handleIssueUpdated(e2, deps);
  const i = (await store.getIntercept("JSM-1")) as Intercept;
  await store.saveIntercept({ ...i, state: "dismissed" });
  assert.equal(await handleIssueUpdated(e3, deps), "hop");
  assert.equal((await store.getIntercept("JSM-1"))?.state, "dismissed");
  assert.equal((await store.listIntercepts()).length, 1);
});

test("hop after prevented intercept returns rebounce", async () => {
  const { deps, store } = setup();
  await handleIssueUpdated(e1, deps);
  await handleIssueUpdated(e2, deps);
  const i = (await store.getIntercept("JSM-1")) as Intercept;
  await store.saveIntercept({ ...i, state: "prevented" });
  assert.equal(await handleIssueUpdated(e3, deps), "rebounce");
  assert.equal((await store.getIntercept("JSM-1"))?.rebounces, 1);
});

test("resolved issue at hop 2 creates no intercept", async () => {
  const { deps, store } = setup(true);
  await handleIssueUpdated(e1, deps);
  assert.equal(await handleIssueUpdated(e2, deps), "hop");
  assert.equal(await store.getIntercept("JSM-1"), undefined);
});

test("retry after Jira failure at hop 2 still creates the intercept", async () => {
  const { deps, store } = setup();
  await handleIssueUpdated(e1, deps);
  const broken = { ...deps, jira: { ...deps.jira, async getIssueContext(): Promise<never> { throw new Error("boom"); } } };
  await assert.rejects(handleIssueUpdated(e2, broken), /boom/);
  assert.equal(await handleIssueUpdated(e2, deps), "intercept");
  assert.equal((await store.listIntercepts()).length, 1);
});
