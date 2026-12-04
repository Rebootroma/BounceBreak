import { extractHop } from "../bounce/hops.ts";
import { proposeOwner } from "../bounce/proposal.ts";
import type { createStore } from "../store/records.ts";
import type * as service from "../jira/service.ts";

export type TriggerDeps = {
  store: ReturnType<typeof createStore>;
  jira: Pick<typeof service, "getIssueContext" | "searchHistory" | "findOwningTeamFieldId">;
  now: () => Date;
};
type Event = Parameters<typeof extractHop>[0];
export type TriggerResult = "ignored" | "hop" | "intercept" | "rebounce";

export async function handleIssueUpdated(event: Event, deps: TriggerDeps): Promise<TriggerResult> {
  const { store, jira, now } = deps;
  const config = await store.getConfig();
  let fieldId = config.fieldId;
  if (!fieldId) {
    fieldId = (await jira.findOwningTeamFieldId(config.fieldMode ?? "forge")) ?? undefined;
    if (!fieldId) return "ignored";
  }

  const hop = extractHop(event, fieldId);
  if (!hop) return "ignored";
  // Duplicate delivery: skip rebounce counting, but still ensure the intercept
  // exists (a prior attempt may have recorded the hop then failed on Jira reads).
  const isNew = await store.appendHop(hop);

  const existing = await store.getIntercept(hop.issueKey);
  if (existing) {
    if (!isNew) return "ignored";
    if (existing.state === "prevented" || existing.state === "prevented-manual") {
      await store.saveIntercept({ ...existing, rebounces: existing.rebounces + 1 });
      return "rebounce";
    }
    return "hop";
  }

  const hops = await store.getHops(hop.issueKey);
  const none = isNew ? "hop" : "ignored";
  if (hops.length < 2) return none;
  const ctx = await jira.getIssueContext(hop.issueKey);
  if (ctx.resolved) return none;

  const history = await jira.searchHistory(ctx.projectKey, fieldId);
  const proposal = proposeOwner({
    history,
    requestType: ctx.requestType,
    issueType: ctx.issueType,
    hops,
    currentTeam: hops[hops.length - 1].to,
    now: now(),
  });
  const created = await store.createInterceptIfAbsent({
    issueKey: hop.issueKey,
    state: "open",
    proposal,
    createdAt: now().toISOString(),
    rebounces: 0,
  });
  return created ? "intercept" : none;
}

export const handle = async (event: Event): Promise<TriggerResult> => {
  const [{ createStore, kvsAdapter }, jira] = await Promise.all([
    import("../store/records.ts"),
    import("../jira/service.ts"),
  ]);
  return handleIssueUpdated(event, { store: createStore(kvsAdapter()), jira, now: () => new Date() });
};
