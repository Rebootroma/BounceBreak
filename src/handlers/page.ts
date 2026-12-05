import { computeStats, type Stats } from "../bounce/stats";
import type { Intercept, Hop } from "../types";
import type { SeedResult } from "../seed/run";

export type PageDeps = {
  store: { listIntercepts(projectKey?: string): Promise<Intercept[]>; listAllHops(projectKey?: string): Promise<Hop[]> };
  seed: (projectKey: string, accountId: string) => Promise<SeedResult>;
  now: () => Date;
  jira: { browsableIssueKeys(accountId: string, issueKeys: string[]): Promise<Set<string>> };
};
export type Dashboard = Stats & { llmOk: boolean };

const DAY = 24 * 60 * 60 * 1000;

// Fails closed: no accountId or a lookup error means no issue is browsable.
async function visibleKeys(deps: PageDeps, accountId: string | undefined, keys: string[]): Promise<Set<string>> {
  if (!accountId || !keys.length) return new Set();
  try {
    return await deps.jira.browsableIssueKeys(accountId, [...new Set(keys)]);
  } catch {
    return new Set();
  }
}

/** Stats for one project, counting only the issues the viewer (accountId) can browse. */
export async function getDashboard(deps: PageDeps, projectKey: string, accountId?: string): Promise<Dashboard> {
  const [allIntercepts, allHops] = await Promise.all([deps.store.listIntercepts(projectKey), deps.store.listAllHops(projectKey)]);
  const visible = await visibleKeys(deps, accountId, [...allIntercepts.map((i) => i.issueKey), ...allHops.map((h) => h.issueKey)]);
  const intercepts = allIntercepts.filter((i) => visible.has(i.issueKey));
  const hops = allHops.filter((h) => visible.has(h.issueKey));
  const to = deps.now();
  const stats = computeStats(intercepts, hops, { from: new Date(to.getTime() - 30 * DAY), to });
  const decided = intercepts
    .filter((i) => i.decidedAt)
    .sort((x, y) => (y.decidedAt as string).localeCompare(x.decidedAt as string));
  return { ...stats, llmOk: decided[0]?.briefKind !== "verbatim" };
}

export async function seedProject(projectKey: string, accountId: string, deps: PageDeps): Promise<SeedResult> {
  return deps.seed(projectKey, accountId);
}

// Resolver wiring: Forge packages are imported lazily so Node tests never load them.
export const pageHandler = async (req: any, ctx: any) => {
  const [{ default: Resolver }, { createStore, kvsAdapter }, { runSeed, realSeedJira }, jira] = await Promise.all([
    import("@forge/resolver"),
    import("../store/records"),
    import("../seed/run"),
    import("../jira/service"),
  ]);
  const deps: PageDeps = {
    store: createStore(kvsAdapter()),
    seed: async (key, acct) => runSeed(key, { ...(await realSeedJira(acct)), deadlineMs: 20000 }),
    now: () => new Date(),
    jira,
  };
  const resolver = new Resolver();
  resolver.define("getDashboard", ({ context }: any) => getDashboard(deps, context.extension.project.key, context.accountId));
  resolver.define("runSeed", ({ context }: any) => seedProject(context.extension.project.key, context.accountId, deps));
  return resolver.getDefinitions()(req, ctx);
};
