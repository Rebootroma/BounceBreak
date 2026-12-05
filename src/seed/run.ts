import { TEAMS, type Team } from "../types";
import type { Config } from "../store/records";
import { seedPlan } from "./plan";

export const SEED_LABEL = "bouncebreak-seed";

export type SeedJira = {
  isProjectAdmin(projectKey: string): Promise<boolean>;
  getFieldMode(): Promise<"forge" | "select">;
  /** Resolves (forge) or creates (select) the Owning team field and options; returns the field id. */
  ensureField(mode: "forge" | "select", options: readonly Team[]): Promise<string>;
  ensureFieldOnScreens(projectKey: string, fieldId: string): Promise<void>;
  getServiceDeskId(projectKey: string): Promise<string | null>;
  listRequestTypes(serviceDeskId: string): Promise<{ types: Array<{ id: string; name: string }>; lookupFailures: number }>;
  findSeedIssue(projectKey: string, summary: string): Promise<string | null>;
  createRequest(serviceDeskId: string, requestTypeId: string, summary: string, description: string): Promise<string>;
  getSeedIssueState(issueKey: string, fieldId: string): Promise<{ labels: string[]; team: Team | null; statusCategory: string | null }>;
  listCommentBodies(issueKey: string): Promise<string[]>;
  addLabel(issueKey: string): Promise<void>;
  setOwningTeam(issueKey: string, fieldId: string, team: Team): Promise<void>;
  /** Transitions to a done-category status; false when none exists, throws if Jira refuses. */
  resolveIssue(issueKey: string): Promise<boolean>;
  addPublicComment(issueKey: string, body: string): Promise<void>;
  saveConfig(c: Config): Promise<void>;
  /** Optional time budget: stop starting new tickets once now() - start >= deadlineMs. */
  now?: () => number;
  deadlineMs?: number;
};

export type SeedResult = { created: number; reused: number; warnings: string[] };

/** Forge auth errors (consent required) must reach the runtime rather than be swallowed. */
export const isAuthError = (e: unknown): boolean => {
  const x = e as { message?: unknown; name?: unknown; code?: unknown } | null;
  return /authentication required/i.test(String(x?.message ?? "")) || [x?.name, x?.code].some((v) => /NEEDS_AUTHENTICATION/i.test(String(v ?? "")));
};

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type RawTransition = { id: string; name?: string; to?: { name?: string; statusCategory?: { key?: string } } };

const BAD_TRANSITION = /cancel|declin|reject|won.?t/i;

/** Picks the done-category transition that reads as "resolved". Cancel/decline/reject-style ones are never picked. */
export function pickResolveTransition<T extends RawTransition>(transitions: readonly T[] | undefined): T | undefined {
  const done = (transitions ?? []).filter((t) => t.to?.statusCategory?.key === "done");
  const label = (t: T) => `${t.name ?? ""} | ${t.to?.name ?? ""}`;
  const good = done.filter((t) => !BAD_TRANSITION.test(label(t)));
  return good.find((t) => /resolve|done|close|complete/i.test(label(t))) ?? good[0];
}

/** First step towards a done transition: a non-done, non-cancel transition, preferring "in progress"-style names. */
export function pickProgressTransition<T extends RawTransition>(transitions: readonly T[] | undefined): T | undefined {
  const label = (t: T) => `${t.name ?? ""} | ${t.to?.name ?? ""}`;
  const open = (transitions ?? []).filter((t) => t.to?.statusCategory?.key !== "done" && !BAD_TRANSITION.test(label(t)));
  return open.find((t) => /progress|start|work|begin/i.test(label(t))) ?? open[0];
}

export type RequestTypeRef = { id: string; name: string };

const KEYWORDS: Record<string, RegExp> = {
  "VPN access": /it help|network|vpn|access/i,
  "Laptop setup": /hardware|laptop|computer/i,
  "Account unlock": /account|password|login/i,
};

/** Seedable only when the type has summary and description fields and nothing else is required. */
export function seedableRequestType(fields: Array<{ fieldId: string; required: boolean }>): boolean {
  const ids = new Set(fields.map((f) => f.fieldId));
  return ids.has("summary") && ids.has("description") && fields.every((f) => !f.required || f.fieldId === "summary" || f.fieldId === "description");
}

/** Maps logical seed request types onto the desk's existing ones (apps cannot create request types). Each existing type is used once. */
export function mapRequestTypes(logical: string[], existing: RequestTypeRef[]): Map<string, RequestTypeRef> {
  const used = new Set<string>();
  const out = new Map<string, RequestTypeRef>();
  const take = (name: string, rt: RequestTypeRef | undefined) => {
    if (!rt) return;
    used.add(rt.id);
    out.set(name, rt);
  };
  const free = () => existing.filter((e) => !used.has(e.id));
  for (const name of logical) take(name, free().find((e) => e.name.toLowerCase() === name.toLowerCase()));
  for (const name of logical) {
    if (out.has(name)) continue;
    const kw = KEYWORDS[name];
    take(name, (kw ? free().find((e) => kw.test(e.name)) : undefined) ?? free().find((e) => !/email/i.test(e.name)));
  }
  return out;
}

/** Runs `worker` over `items` with at most `limit` in flight; `canStart` is checked before each item. */
async function pool<T>(items: readonly T[], limit: number, canStart: () => boolean, worker: (item: T) => Promise<void>) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      if (!canStart()) return;
      await worker(items[next++]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

/** Seed ticket concurrency; modest to stay under Jira rate limits. */
export const SEED_CONCURRENCY = 4;

export async function runSeed(projectKey: string, jira: SeedJira): Promise<SeedResult> {
  if (!(await jira.isProjectAdmin(projectKey))) throw new Error("Project admin required to seed");
  const sd = await jira.getServiceDeskId(projectKey);
  if (!sd) throw new Error("Not a JSM service project");

  const clock = jira.now ?? Date.now;
  const start = clock();
  let partial = false;
  const outOfTime = () => {
    if (partial) return true;
    if (jira.deadlineMs !== undefined && clock() - start >= jira.deadlineMs) {
      partial = true;
      return true;
    }
    return false;
  };

  const plan = seedPlan();
  const warnings: string[] = [];
  let created = 0;
  let reused = 0;

  const mode = await jira.getFieldMode();
  const fieldId = await jira.ensureField(mode, TEAMS);
  await jira.saveConfig({ fieldId, fieldMode: mode, projectKey });
  await jira.ensureFieldOnScreens(projectKey, fieldId);

  const { types: existingTypes, lookupFailures } = await jira.listRequestTypes(sd);
  if (lookupFailures > 0) warnings.push(`Could not check ${lookupFailures} request type(s) (Jira busy). Click Seed demo again if tickets are missing.`);
  const rtMap = mapRequestTypes(plan.requestTypes, existingTypes);
  const missingRt = new Set<string>();

  // Finds or creates the ticket; null when creation failed (warning already recorded).
  const ensureTicket = async (t: { summary: string; requestType: string; description: string }) => {
    try {
      const existing = await jira.findSeedIssue(projectKey, t.summary);
      if (existing) {
        reused++;
        return existing;
      }
      const rt = rtMap.get(t.requestType);
      if (!rt) {
        if (!missingRt.has(t.requestType)) {
          missingRt.add(t.requestType);
          warnings.push(`No request type available for ${t.requestType}`);
        }
        return null;
      }
      const key = await jira.createRequest(sd, rt.id, t.summary, t.description);
      created++;
      return key;
    } catch (e) {
      if (isAuthError(e)) throw e;
      warnings.push(`Could not create "${t.summary}" — ${msgOf(e)}`);
      return null;
    }
  };
  const step = async (key: string, what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      if (isAuthError(e)) throw e;
      warnings.push(`${what} failed for ${key} — ${msgOf(e)}`);
    }
  };

  const resolvedWork = async (t: (typeof plan.resolved)[number]) => {
    const key = await ensureTicket(t);
    if (!key) return;
    let state: { labels: string[]; team: Team | null; statusCategory: string | null } | null = null;
    await step(key, "Read state", async () => {
      state = await jira.getSeedIssueState(key, fieldId);
    });
    if (!state) return;
    const st = state as { labels: string[]; team: Team | null; statusCategory: string | null };
    if (!st.labels.includes(SEED_LABEL)) await step(key, "Label", () => jira.addLabel(key));
    if (st.team !== t.finalTeam) await step(key, "Set team", () => jira.setOwningTeam(key, fieldId, t.finalTeam));
    if (st.statusCategory !== "done") {
      try {
        if (!(await jira.resolveIssue(key))) warnings.push(`Could not resolve ${key} — no done transition (cancel/decline-style transitions are skipped)`);
      } catch (e) {
        if (isAuthError(e)) throw e;
        warnings.push(`Could not resolve ${key} — ${msgOf(e)}`);
      }
    }
  };
  const openWork = async (t: (typeof plan.open)[number]) => {
    const key = await ensureTicket(t);
    if (!key) return;
    let labels: string[] | null = null;
    let bodies: string[] | null = null;
    let team: Team | null = null;
    await step(key, "Read state", async () => {
      const st = await jira.getSeedIssueState(key, fieldId);
      labels = st.labels;
      team = st.team;
      bodies = (await jira.listCommentBodies(key)).map((b) => b.trim());
    });
    if (!labels || !bodies) return;
    if (!(labels as string[]).includes(SEED_LABEL)) await step(key, "Label", () => jira.addLabel(key));
    // Only when empty, so re-running never overwrites a judge's edits.
    if ((team as Team | null) === null) await step(key, "Set team", () => jira.setOwningTeam(key, fieldId, t.startTeam));
    for (const c of t.comments) {
      if ((bodies as string[]).includes(c.trim())) continue;
      await step(key, "Comment", () => jira.addPublicComment(key, c));
    }
  };
  // One pool over both lists: ticket steps stay sequential per ticket, tickets overlap.
  const jobs: Array<() => Promise<void>> = [
    ...plan.resolved.map((t) => () => resolvedWork(t)),
    ...plan.open.map((t) => () => openWork(t)),
  ];
  await pool(jobs, SEED_CONCURRENCY, () => !outOfTime(), (job) => job());

  if (partial) warnings.push("Seed partial — click Seed demo again to continue");
  return { created, reused, warnings };
}

export async function realSeedJira(accountId: string): Promise<SeedJira> {
  const s = await import("../jira/service");
  return {
    isProjectAdmin: (k) => s.isProjectAdmin(k, accountId),
    getFieldMode: s.getSeedFieldMode,
    ensureField: s.ensureOwningTeamField,
    ensureFieldOnScreens: s.ensureFieldOnScreens,
    getServiceDeskId: s.getServiceDeskId,
    listRequestTypes: s.listRequestTypes,
    findSeedIssue: s.findSeedIssue,
    createRequest: (sd, rt, summary, description) => s.createSeedRequest(sd, rt, summary, description, accountId),
    getSeedIssueState: s.getSeedIssueState,
    listCommentBodies: s.listSeedCommentBodies,
    addLabel: s.addSeedLabel,
    setOwningTeam: s.setOwningTeam,
    resolveIssue: s.resolveSeedIssue,
    addPublicComment: s.addPublicComment,
    saveConfig: s.saveSeedConfig,
  };
}
