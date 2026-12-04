import type { Hop, Intercept } from "../types.ts";

export type Kv = {
  get<T>(k: string): Promise<T | undefined>;
  set(k: string, v: unknown): Promise<void>;
  listByPrefix<T>(p: string): Promise<Array<{ key: string; value: T }>>;
};

export type Config = { fieldId?: string; fieldMode?: "forge" | "select"; projectKey?: string };

// @forge/kvs is imported lazily so Node tests never load it.
export function kvsAdapter(): Kv {
  return {
    async get<T>(k: string) {
      const { kvs } = await import("@forge/kvs");
      return (await kvs.get(k)) as T | undefined;
    },
    async set(k: string, v: unknown) {
      const { kvs } = await import("@forge/kvs");
      await kvs.set(k, v as any);
    },
    async listByPrefix<T>(p: string) {
      const { kvs, WhereConditions } = await import("@forge/kvs");
      const out: Array<{ key: string; value: T }> = [];
      let cursor: string | undefined;
      do {
        let q = kvs.query().where("key", WhereConditions.beginsWith(p)).limit(100);
        if (cursor) q = q.cursor(cursor);
        const page = await q.getMany();
        for (const r of page.results) out.push({ key: r.key, value: r.value as T });
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
  };
}

const hopKey = (issueKey: string, id: string) => `hop:${issueKey}:${id}`;
const intKey = (issueKey: string) => `int:${issueKey}`;
const byAt = (a: Hop, b: Hop) => a.at.localeCompare(b.at);

// Note: get-then-set is not atomic; acceptable at demo volume.
export function createStore(kv: Kv) {
  return {
    async appendHop(h: Hop): Promise<boolean> {
      const k = hopKey(h.issueKey, h.id);
      if ((await kv.get<Hop>(k)) !== undefined) return false;
      await kv.set(k, h);
      return true;
    },
    async getHops(issueKey: string): Promise<Hop[]> {
      const rows = await kv.listByPrefix<Hop>(`hop:${issueKey}:`);
      return rows.map((r) => r.value).sort(byAt);
    },
    async createInterceptIfAbsent(i: Intercept): Promise<boolean> {
      const k = intKey(i.issueKey);
      if ((await kv.get<Intercept>(k)) !== undefined) return false;
      await kv.set(k, i);
      return true;
    },
    getIntercept(issueKey: string): Promise<Intercept | undefined> {
      return kv.get<Intercept>(intKey(issueKey));
    },
    saveIntercept(i: Intercept): Promise<void> {
      return kv.set(intKey(i.issueKey), i);
    },
    async listIntercepts(): Promise<Intercept[]> {
      return (await kv.listByPrefix<Intercept>("int:")).map((r) => r.value);
    },
    async listAllHops(): Promise<Hop[]> {
      return (await kv.listByPrefix<Hop>("hop:")).map((r) => r.value).sort(byAt);
    },
    async getConfig(): Promise<Config> {
      return (await kv.get<Config>("config")) ?? {};
    },
    async setConfig(c: Config): Promise<void> {
      await kv.set("config", { ...(await kv.get<Config>("config")), ...c });
    },
  };
}
