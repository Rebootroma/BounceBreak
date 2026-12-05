import type { Hop, Intercept } from "../types";

export type Kv = {
  get<T>(k: string): Promise<T | undefined>;
  set(k: string, v: unknown): Promise<void>;
  /** Writes only when the key is absent. Returns false when the key already exists. */
  setIfAbsent(k: string, v: unknown): Promise<boolean>;
  delete(k: string): Promise<void>;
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
    async setIfAbsent(k: string, v: unknown) {
      const { kvs, ForgeKvsAPIError } = await import("@forge/kvs");
      try {
        await kvs.set(k, v as any, { keyPolicy: "FAIL_IF_EXISTS" });
        return true;
      } catch (e) {
        // The conflict error code is not documented in @forge/kvs, so catch only ForgeKvsAPIError
        // and confirm the key really exists. Anything else is rethrown.
        if (e instanceof ForgeKvsAPIError && (await kvs.get(k)) !== undefined) return false;
        throw e;
      }
    },
    async delete(k: string) {
      const { kvs } = await import("@forge/kvs");
      await kvs.delete(k);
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
const decKey = (issueKey: string) => `dec:${issueKey}`;

export type DecisionClaim = { accountId: string; at: string };
const byAt = (a: Hop, b: Hop) => a.at.localeCompare(b.at);

export function createStore(kv: Kv) {
  return {
    async appendHop(h: Hop): Promise<boolean> {
      const k = hopKey(h.issueKey, h.id);
      return kv.setIfAbsent(k, h);
    },
    async getHops(issueKey: string): Promise<Hop[]> {
      const rows = await kv.listByPrefix<Hop>(`hop:${issueKey}:`);
      return rows.map((r) => r.value).sort(byAt);
    },
    async createInterceptIfAbsent(i: Intercept): Promise<boolean> {
      const k = intKey(i.issueKey);
      return kv.setIfAbsent(k, i);
    },
    getIntercept(issueKey: string): Promise<Intercept | undefined> {
      return kv.get<Intercept>(intKey(issueKey));
    },
    saveIntercept(i: Intercept): Promise<void> {
      return kv.set(intKey(i.issueKey), i);
    },
    /** Claims the one decision for an issue (set-if-absent). False when someone already holds or used the claim. */
    claimDecision(issueKey: string, claim: DecisionClaim): Promise<boolean> {
      return kv.setIfAbsent(decKey(issueKey), claim);
    },
    getDecisionClaim(issueKey: string): Promise<DecisionClaim | undefined> {
      return kv.get<DecisionClaim>(decKey(issueKey));
    },
    /** Gives the claim back so the decision can be retried. Only for failures before any Jira write. */
    releaseDecision(issueKey: string): Promise<void> {
      return kv.delete(decKey(issueKey));
    },
    // The trailing "-" keeps project IT from matching ITS-1.
    async listIntercepts(projectKey?: string): Promise<Intercept[]> {
      return (await kv.listByPrefix<Intercept>(projectKey ? `int:${projectKey}-` : "int:")).map((r) => r.value);
    },
    async listAllHops(projectKey?: string): Promise<Hop[]> {
      return (await kv.listByPrefix<Hop>(projectKey ? `hop:${projectKey}-` : "hop:")).map((r) => r.value).sort(byAt);
    },
    async getConfig(): Promise<Config> {
      return (await kv.get<Config>("config")) ?? {};
    },
    async setConfig(c: Config): Promise<void> {
      await kv.set("config", { ...(await kv.get<Config>("config")), ...c });
    },
  };
}
