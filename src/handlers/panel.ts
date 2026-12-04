import { briefAdf, customerInput } from "../bounce/brief.ts";
import { extractFacts, type LlmDeps } from "../bounce/llm.ts";
import { TEAMS, type Hop, type Intercept, type Team } from "../types.ts";
import type { createStore } from "../store/records.ts";
import type * as service from "../jira/service.ts";

export type PanelDeps = {
  store: ReturnType<typeof createStore>;
  jira: Pick<
    typeof service,
    | "getIssueContext" | "getComments" | "getAppAccountId" | "findOwningTeamFieldId"
    | "setOwningTeam" | "postInternalComment"
  >;
  chat: LlmDeps["chat"];
  now: () => Date;
};

export type Action = { kind: "accept" } | { kind: "pick"; team: Team } | { kind: "dismiss" };
export type PanelState = { hops: Hop[]; intercept: Intercept | null; teams: readonly Team[] };

export function formatDuration(fromIso: string, toIso: string): string {
  const mins = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000));
  if (mins < 60) return `${mins} min`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} h ${mins % 60} min`;
  return `${Math.floor(mins / (24 * 60))} d`;
}

export async function getPanelState(issueKey: string, deps: PanelDeps): Promise<PanelState> {
  const [hops, intercept] = await Promise.all([deps.store.getHops(issueKey), deps.store.getIntercept(issueKey)]);
  return { hops, intercept: intercept ?? null, teams: TEAMS };
}

export async function decide(issueKey: string, action: Action, deps: PanelDeps): Promise<Intercept> {
  const { store, jira, chat, now } = deps;
  const current = await store.getIntercept(issueKey);
  if (!current) throw new Error("No intercept for this issue");
  if (current.state !== "open") throw new Error("Already decided");
  const decidedAt = now().toISOString();

  if (action.kind === "dismiss") {
    const saved: Intercept = { ...current, state: "dismissed", decidedAt };
    await store.saveIntercept(saved);
    return saved;
  }

  const { proposal } = current;
  if (action.kind === "pick" && !TEAMS.includes(action.team)) throw new Error("Unknown team");
  if (action.kind === "accept" && !proposal.team) throw new Error("No team to route to");
  const routedTo = action.kind === "pick" ? action.team : (proposal.team as Team);
  const hops = await store.getHops(issueKey);

  const [ctx, comments, appId] = await Promise.all([
    jira.getIssueContext(issueKey),
    jira.getComments(issueKey),
    jira.getAppAccountId(),
  ]);
  const input = customerInput({ description: ctx.description, created: ctx.created }, comments, appId);
  const { facts, kind } = await extractFacts(input, { chat, timeoutMs: 10000 });

  if (!(action.kind === "accept" && proposal.keep)) {
    const config = await store.getConfig();
    const fieldId = config.fieldId ?? (await jira.findOwningTeamFieldId(config.fieldMode ?? "forge"));
    if (!fieldId) throw new Error("Owning team field not found");
    await jira.setOwningTeam(issueKey, fieldId, routedTo);
  }
  await jira.postInternalComment(issueKey, briefAdf({ hops, routedTo, facts, kind, proposalWhy: proposal.why }));

  const saved: Intercept = {
    ...current,
    state: action.kind === "accept" ? "prevented" : "prevented-manual",
    routedTo,
    briefKind: kind,
    decidedAt,
  };
  await store.saveIntercept(saved);
  return saved;
}

// Resolver wiring: Forge packages are imported lazily so Node tests never load them.
export const panelHandler = async (req: any, ctx: any) => {
  const [{ default: Resolver }, { createStore, kvsAdapter }, jira, { chat }] = await Promise.all([
    import("@forge/resolver"),
    import("../store/records.ts"),
    import("../jira/service.ts"),
    import("@forge/llm"),
  ]);
  const deps: PanelDeps = { store: createStore(kvsAdapter()), jira, chat, now: () => new Date() };
  const resolver = new Resolver();
  const keyOf = (r: any): string => r.context.extension.issue.key;
  resolver.define("getState", ({ context }: any) => getPanelState(keyOf({ context }), deps));
  resolver.define("decide", ({ payload, context }: any) => decide(keyOf({ context }), payload.action, deps));
  return resolver.getDefinitions()(req, ctx);
};
