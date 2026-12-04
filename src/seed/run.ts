import { TEAMS, type Team } from "../types.ts";
import type { Config } from "../store/records.ts";
import { seedPlan } from "./plan.ts";

export const SEED_LABEL = "bouncebreak-seed";

export type SeedJira = {
  isProjectAdmin(projectKey: string): Promise<boolean>;
  getFieldMode(): Promise<"forge" | "select">;
  /** Resolves (forge) or creates (select) the Owning team field and options; returns the field id. */
  ensureField(mode: "forge" | "select", options: readonly Team[]): Promise<string>;
  ensureFieldOnScreens(projectKey: string, fieldId: string): Promise<void>;
  getServiceDeskId(projectKey: string): Promise<string | null>;
  listRequestTypes(serviceDeskId: string): Promise<string[]>;
  createRequestType(serviceDeskId: string, name: string): Promise<void>;
  findSeedIssue(projectKey: string, summary: string): Promise<string | null>;
  createRequest(serviceDeskId: string, requestType: string, summary: string, description: string): Promise<string>;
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

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

  const have = new Set(await jira.listRequestTypes(sd));
  let refused = false;
  for (const name of plan.requestTypes) {
    if (have.has(name)) continue;
    try {
      await jira.createRequestType(sd, name);
      created++;
    } catch {
      refused = true;
    }
  }
  if (refused) warnings.push("Request types not created — seed uses issue type history");

  // Finds or creates the ticket; null when creation failed (warning already recorded).
  const ensureTicket = async (t: { summary: string; requestType: string; description: string }) => {
    try {
      const existing = await jira.findSeedIssue(projectKey, t.summary);
      if (existing) {
        reused++;
        return existing;
      }
      const key = await jira.createRequest(sd, t.requestType, t.summary, t.description);
      created++;
      return key;
    } catch (e) {
      warnings.push(`Could not create "${t.summary}" — ${msgOf(e)}`);
      return null;
    }
  };
  const step = async (key: string, what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      warnings.push(`${what} failed for ${key} — ${msgOf(e)}`);
    }
  };

  for (const t of plan.resolved) {
    if (outOfTime()) break;
    const key = await ensureTicket(t);
    if (!key) continue;
    let state: { labels: string[]; team: Team | null; statusCategory: string | null } | null = null;
    await step(key, "Read state", async () => {
      state = await jira.getSeedIssueState(key, fieldId);
    });
    if (!state) continue;
    const st = state as { labels: string[]; team: Team | null; statusCategory: string | null };
    if (!st.labels.includes(SEED_LABEL)) await step(key, "Label", () => jira.addLabel(key));
    if (st.team !== t.finalTeam) await step(key, "Set team", () => jira.setOwningTeam(key, fieldId, t.finalTeam));
    if (st.statusCategory !== "done") {
      try {
        if (!(await jira.resolveIssue(key))) warnings.push(`Could not resolve ${key} — no done transition`);
      } catch (e) {
        warnings.push(`Could not resolve ${key} — ${msgOf(e)}`);
      }
    }
  }

  for (const t of plan.open) {
    if (outOfTime()) break;
    const key = await ensureTicket(t);
    if (!key) continue;
    let labels: string[] | null = null;
    let bodies: string[] | null = null;
    await step(key, "Read state", async () => {
      labels = (await jira.getSeedIssueState(key, fieldId)).labels;
      bodies = (await jira.listCommentBodies(key)).map((b) => b.trim());
    });
    if (!labels || !bodies) continue;
    if (!(labels as string[]).includes(SEED_LABEL)) await step(key, "Label", () => jira.addLabel(key));
    for (const c of t.comments) {
      if ((bodies as string[]).includes(c.trim())) continue;
      await step(key, "Comment", () => jira.addPublicComment(key, c));
    }
  }

  if (partial) warnings.push("Seed partial — click Seed demo again to continue");
  return { created, reused, warnings };
}

export async function realSeedJira(): Promise<SeedJira> {
  const s = await import("../jira/service.ts");
  let rtIds: Map<string, string> | undefined; // request-type ids, fetched once per run (after type creation)
  return {
    isProjectAdmin: s.isProjectAdmin,
    getFieldMode: s.getSeedFieldMode,
    ensureField: s.ensureOwningTeamField,
    ensureFieldOnScreens: s.ensureFieldOnScreens,
    getServiceDeskId: s.getServiceDeskId,
    listRequestTypes: s.listRequestTypeNames,
    createRequestType: s.createRequestType,
    findSeedIssue: s.findSeedIssue,
    createRequest: async (sd, rt, summary, description) => {
      rtIds ??= await s.requestTypeMap(sd);
      return s.createSeedRequest(sd, rt, summary, description, rtIds);
    },
    getSeedIssueState: s.getSeedIssueState,
    listCommentBodies: s.listSeedCommentBodies,
    addLabel: s.addSeedLabel,
    setOwningTeam: s.setOwningTeam,
    resolveIssue: s.resolveSeedIssue,
    addPublicComment: s.addPublicComment,
    saveConfig: s.saveSeedConfig,
  };
}
