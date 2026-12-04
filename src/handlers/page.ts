import { computeStats, type Stats } from "../bounce/stats";
import type { Intercept, Hop } from "../types";
import type { SeedResult } from "../seed/run";

export type PageDeps = {
  store: { listIntercepts(): Promise<Intercept[]>; listAllHops(): Promise<Hop[]> };
  /** asUser() probe; any throw (e.g. Forge "Authentication Required") must escape so Forge prompts for consent. */
  probeUser: () => Promise<void>;
  seed: (projectKey: string) => Promise<SeedResult>;
  now: () => Date;
};
export type Dashboard = Stats & { llmOk: boolean };

const DAY = 24 * 60 * 60 * 1000;

export async function getDashboard(deps: PageDeps): Promise<Dashboard> {
  const [intercepts, hops] = await Promise.all([deps.store.listIntercepts(), deps.store.listAllHops()]);
  const to = deps.now();
  const stats = computeStats(intercepts, hops, { from: new Date(to.getTime() - 30 * DAY), to });
  const decided = intercepts
    .filter((i) => i.decidedAt)
    .sort((x, y) => (y.decidedAt as string).localeCompare(x.decidedAt as string));
  return { ...stats, llmOk: decided[0]?.briefKind !== "verbatim" };
}

export async function seedProject(projectKey: string, deps: PageDeps): Promise<SeedResult> {
  await deps.probeUser(); // before the admin check, outside any try/catch
  return deps.seed(projectKey);
}

// Resolver wiring: Forge packages are imported lazily so Node tests never load them.
export const pageHandler = async (req: any, ctx: any) => {
  const [{ default: Resolver }, { createStore, kvsAdapter }, { runSeed, realSeedJira }] = await Promise.all([
    import("@forge/resolver"),
    import("../store/records"),
    import("../seed/run"),
  ]);
  const deps: PageDeps = {
    store: createStore(kvsAdapter()),
    probeUser: async () => (await import("../jira/service")).probeUser(),
    seed: async (key) => runSeed(key, { ...(await realSeedJira()), deadlineMs: 20000 }),
    now: () => new Date(),
  };
  const resolver = new Resolver();
  resolver.define("getDashboard", () => getDashboard(deps));
  resolver.define("runSeed", ({ context }: any) => seedProject(context.extension.project.key, deps));
  return resolver.getDefinitions()(req, ctx);
};
