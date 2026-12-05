import { BRIEF_HEADER, briefAdf, customerInput, needsFieldWrite, routingLine } from "../bounce/brief";
import { extractFacts, type LlmDeps } from "../bounce/llm";
import { TEAMS, type Hop, type Intercept, type Team } from "../types";
import type { createStore } from "../store/records";
import type * as service from "../jira/service";

export type PanelDeps = {
  store: ReturnType<typeof createStore>;
  jira: Pick<
    typeof service,
    | "getIssueContext" | "getComments" | "findOwningTeamFieldId"
    | "setOwningTeam" | "postInternalComment" | "hasIssuePermissions" | "browsableIssueKeys"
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

/**
 * The intercept as the viewer may see it: evidence limited to issues they can browse. The stored record is unchanged.
 * Fails closed: no accountId or a lookup error leaves no evidence.
 */
async function forViewer(intercept: Intercept, deps: PanelDeps, accountId: string | undefined): Promise<Intercept> {
  const keys = [...new Set(intercept.proposal.evidence.map((e) => e.issueKey))];
  if (!keys.length) return intercept;
  let visible = new Set<string>();
  if (accountId) {
    try {
      visible = await deps.jira.browsableIssueKeys(accountId, keys);
    } catch {
      visible = new Set();
    }
  }
  return { ...intercept, proposal: { ...intercept.proposal, evidence: intercept.proposal.evidence.filter((e) => visible.has(e.issueKey)) } };
}

export async function getPanelState(issueKey: string, deps: PanelDeps, accountId?: string): Promise<PanelState> {
  const [hops, intercept] = await Promise.all([deps.store.getHops(issueKey), deps.store.getIntercept(issueKey)]);
  return { hops, intercept: intercept ? await forViewer(intercept, deps, accountId) : null, teams: TEAMS };
}

export const PERMISSION_REFUSAL = "You need Edit and Comment permission on this project.";
export const ALREADY_DECIDED = "Already decided";
export const ALREADY_RESOLVED = "Ticket is already resolved";
/** A claim this old on a card that is still open belongs to an attempt that died after writing to Jira. */
export const STALE_CLAIM_MS = 2 * 60 * 1000;

/** True when a handoff brief is already on the ticket. One decision per ticket, so any brief is this decision's. */
export function hasHandoffBrief(comments: ReadonlyArray<{ text: string }>): boolean {
  return comments.some((c) => c.text.trimStart().startsWith(BRIEF_HEADER));
}

export async function decide(issueKey: string, action: Action, deps: PanelDeps, accountId?: string): Promise<Intercept> {
  const { store, jira, chat, now } = deps;
  if (!accountId || !(await jira.hasIssuePermissions(issueKey, accountId, ["EDIT_ISSUES", "ADD_COMMENTS"]))) {
    throw new Error(PERMISSION_REFUSAL);
  }
  if (!["accept", "pick", "dismiss"].includes((action as { kind?: string } | null)?.kind ?? "")) throw new Error("Unknown action");
  const current = await store.getIntercept(issueKey);
  if (!current) throw new Error("No intercept for this issue");
  if (current.state !== "open") throw new Error(ALREADY_DECIDED);
  if (action.kind === "pick" && !TEAMS.includes(action.team)) throw new Error("Unknown team");
  if (action.kind === "accept" && !current.proposal.team) throw new Error("No team to route to");

  // Only one decision per issue: two users can both pass the open check above, but only one gets the claim.
  const claim = { accountId, at: now().toISOString() };
  if (!(await store.claimDecision(issueKey, claim))) {
    // The card is still open but the claim is held. A fresh claim is a decision in flight. A stale one means an
    // earlier attempt wrote to Jira and then failed to save: take it over. The field write and the brief are both
    // idempotent (current team and existing brief are checked below), so finishing the decision is safe.
    const held = await store.getDecisionClaim(issueKey);
    const age = held ? now().getTime() - Date.parse(held.at) : Infinity;
    if (!(age > STALE_CLAIM_MS)) throw new Error(ALREADY_DECIDED);
    const again = await store.getDecisionClaim(issueKey);
    if (held && again?.at !== held.at) throw new Error(ALREADY_DECIDED);
    await store.releaseDecision(issueKey);
    if (!(await store.claimDecision(issueKey, claim))) throw new Error(ALREADY_DECIDED);
  }

  // Until something is written to Jira, any failure gives the claim back so the user can retry.
  // Once the field or the comment is written, the claim is kept so a retry cannot write twice.
  let committed = false;
  try {
    const fresh = await store.getIntercept(issueKey);
    if (!fresh || fresh.state !== "open") throw new Error(ALREADY_DECIDED);
    const decidedAt = now().toISOString();

    if (action.kind === "dismiss") {
      const saved: Intercept = { ...fresh, state: "dismissed", decidedAt };
      await store.saveIntercept(saved);
      committed = true;
      return forViewer(saved, deps, accountId);
    }

    const { proposal } = fresh;
    const routedTo = action.kind === "pick" ? action.team : (proposal.team as Team);
    const hops = await store.getHops(issueKey);

    // Live state, read after claiming: a resolved ticket is refused, and the field write uses the current team.
    const [ctx, comments] = await Promise.all([jira.getIssueContext(issueKey), jira.getComments(issueKey)]);
    if (ctx.resolved) throw new Error(ALREADY_RESOLVED);
    const input = customerInput({ description: ctx.description, created: ctx.created }, comments);
    const { facts, kind } = await extractFacts(input, { chat, timeoutMs: 10000 });

    if (needsFieldWrite(ctx.currentTeam, routedTo)) {
      const config = await store.getConfig();
      const fieldId = config.fieldId ?? (await jira.findOwningTeamFieldId(config.fieldMode ?? "forge"));
      if (!fieldId) throw new Error("Owning team field not found");
      await jira.setOwningTeam(issueKey, fieldId, routedTo);
      committed = true;
    }

    const adf = briefAdf({ hops, routedTo, facts, kind, routing: routingLine({ routedTo, how: action.kind, currentTeam: ctx.currentTeam, proposal }) });
    // A brief already on the ticket (from an attempt that died before saving) is not posted twice.
    let briefPosted = hasHandoffBrief(comments);
    if (briefPosted) committed = true;
    let postError: unknown;
    for (let attempt = 0; attempt < 2 && !briefPosted; attempt++) {
      try {
        await jira.postInternalComment(issueKey, adf);
        briefPosted = true;
        committed = true;
      } catch (e) {
        postError = e;
        // Jira may have saved the comment even though the reply was lost: look before posting again.
        if (await jira.getComments(issueKey).then(hasHandoffBrief, () => false)) {
          briefPosted = true;
          committed = true;
        }
      }
    }
    // Nothing written yet (the team was already right): fail so the user can retry the whole decision.
    if (!briefPosted && !committed) throw postError;

    // The field was written but the brief was not: record the decision anyway and flag the missing brief.
    const saved: Intercept = {
      ...fresh,
      state: action.kind === "accept" ? "prevented" : "prevented-manual",
      routedTo,
      briefKind: kind,
      briefPosted,
      decidedAt,
    };
    await store.saveIntercept(saved);
    return forViewer(saved, deps, accountId);
  } catch (e) {
    if (!committed) await store.releaseDecision(issueKey).catch(() => undefined);
    throw e;
  }
}

// Resolver wiring: Forge packages are imported lazily so Node tests never load them.
export const panelHandler = async (req: any, ctx: any) => {
  const [{ default: Resolver }, { createStore, kvsAdapter }, jira, { chat }] = await Promise.all([
    import("@forge/resolver"),
    import("../store/records"),
    import("../jira/service"),
    import("@forge/llm"),
  ]);
  const deps: PanelDeps = { store: createStore(kvsAdapter()), jira, chat, now: () => new Date() };
  const resolver = new Resolver();
  const keyOf = (r: any): string => r.context.extension.issue.key;
  resolver.define("getState", ({ context }: any) => getPanelState(keyOf({ context }), deps, context.accountId));
  resolver.define("decide", ({ payload, context }: any) => decide(keyOf({ context }), payload.action, deps, context.accountId));
  return resolver.getDefinitions()(req, ctx);
};

export type ContextStatus = { status?: { type: "lozenge"; value: { label: string; type: "removed" | "success" | "default" | "inprogress" } } };

/** Lozenge for the issue-view context item: intercept state first, then the hop count. No hops -> no status. */
export function contextStatus(hops: Hop[], intercept: Intercept | null): ContextStatus {
  const lozenge = (label: string, type: "removed" | "success" | "default" | "inprogress"): ContextStatus => ({ status: { type: "lozenge", value: { label, type } } });
  if (intercept?.state === "open") return lozenge(hops.length >= 2 ? `Bounced ${hops.length}×` : "Bounced", "removed");
  if (intercept?.state === "prevented" || intercept?.state === "prevented-manual") return lozenge("Routed", "success");
  if (intercept?.state === "dismissed") return lozenge("Dismissed", "default");
  if (hops.length >= 1) return lozenge(hops.length === 1 ? "1 hop" : `${hops.length} hops`, "inprogress");
  return {};
}

// dynamicProperties handler for jira:issueContext: Jira calls it with payload.extension.issue.key.
export const contextStatusHandler = async (payload: any) => {
  const { createStore, kvsAdapter } = await import("../store/records");
  const store = createStore(kvsAdapter());
  const key: string = payload.extension.issue.key;
  const [hops, intercept] = await Promise.all([store.getHops(key), store.getIntercept(key)]);
  return contextStatus(hops, intercept ?? null);
};
