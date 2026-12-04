import { TEAMS, type Team } from "../types.ts";
import type { Config } from "../store/records.ts";
import { seedPlan } from "./plan.ts";

export type SeedJira = {
  isProjectAdmin(projectKey: string): Promise<boolean>;
  getFieldMode(): Promise<"forge" | "select">;
  /** Resolves (forge) or creates (select) the Owning team field and options; returns the field id. */
  ensureField(mode: "forge" | "select", options: readonly Team[]): Promise<string>;
  ensureFieldOnScreens(projectKey: string, fieldId: string): Promise<void>;
  getServiceDeskId(projectKey: string): Promise<string | null>;
  listRequestTypes(serviceDeskId: string): Promise<string[]>;
  createRequestType(serviceDeskId: string, name: string): Promise<void>;
  findSeedIssue(summary: string): Promise<string | null>;
  createRequest(serviceDeskId: string, requestType: string, summary: string, description: string): Promise<string>;
  addLabel(issueKey: string): Promise<void>;
  setOwningTeam(issueKey: string, fieldId: string, team: Team): Promise<void>;
  /** Transitions to a done-category status; false when no such transition exists. */
  resolveIssue(issueKey: string): Promise<boolean>;
  addPublicComment(issueKey: string, body: string): Promise<void>;
  saveConfig(c: Config): Promise<void>;
};

export type SeedResult = { created: number; reused: number; warnings: string[] };

export async function runSeed(projectKey: string, jira: SeedJira): Promise<SeedResult> {
  if (!(await jira.isProjectAdmin(projectKey))) throw new Error("Project admin required to seed");
  const sd = await jira.getServiceDeskId(projectKey);
  if (!sd) throw new Error("Not a JSM service project");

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

  for (const t of plan.resolved) {
    if (await jira.findSeedIssue(t.summary)) {
      reused++;
      continue;
    }
    const key = await jira.createRequest(sd, t.requestType, t.summary, t.description);
    created++;
    await jira.addLabel(key);
    await jira.setOwningTeam(key, fieldId, t.finalTeam);
    if (!(await jira.resolveIssue(key))) warnings.push(`Could not resolve ${key} — no done transition`);
  }

  for (const t of plan.open) {
    if (await jira.findSeedIssue(t.summary)) {
      reused++;
      continue;
    }
    const key = await jira.createRequest(sd, t.requestType, t.summary, t.description);
    created++;
    await jira.addLabel(key);
    for (const c of t.comments) await jira.addPublicComment(key, c);
  }

  return { created, reused, warnings };
}

export async function realSeedJira(): Promise<SeedJira> {
  const s = await import("../jira/service.ts");
  return {
    isProjectAdmin: s.isProjectAdmin,
    getFieldMode: s.getSeedFieldMode,
    ensureField: s.ensureOwningTeamField,
    ensureFieldOnScreens: s.ensureFieldOnScreens,
    getServiceDeskId: s.getServiceDeskId,
    listRequestTypes: s.listRequestTypeNames,
    createRequestType: s.createRequestType,
    findSeedIssue: s.findSeedIssue,
    createRequest: s.createSeedRequest,
    addLabel: s.addSeedLabel,
    setOwningTeam: s.setOwningTeam,
    resolveIssue: s.resolveSeedIssue,
    addPublicComment: s.addPublicComment,
    saveConfig: s.saveSeedConfig,
  };
}
