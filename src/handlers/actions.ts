import { computeStats } from "../bounce/stats";
import { chainOf, exceptionBriefMarkdown, loopPairLine, summaryLines, worstPairLine } from "../bounce/exception-brief";
import { toAdfParagraph } from "../jira/rest";
import type { Hop, Intercept } from "../types";

/** Words for people: the stored state names predate the "Routed" wording. */
export function stateLabel(i: Pick<Intercept, "state" | "routedTo">): string {
  if (i.state === "prevented") return `routed to ${i.routedTo ?? "the proposed team"} (proposal accepted)`;
  if (i.state === "prevented-manual") return `routed to ${i.routedTo ?? "a picked team"} (team picked by hand)`;
  return i.state;
}

export type ActionDeps = {
  store: { listIntercepts(projectKey?: string): Promise<Intercept[]>; listAllHops(projectKey?: string): Promise<Hop[]>; getIntercept(k: string): Promise<Intercept | undefined> };
  now: () => Date;
  jira: {
    postInternalComment(issueKey: string, adf: object): Promise<void>;
    hasIssuePermissions(issueKey: string, accountId: string, permissions: readonly string[]): Promise<boolean>;
    browsableProjectKeys(accountId: string, projectKeys: string[]): Promise<Set<string>>;
    browsableIssueKeys(accountId: string, issueKeys: string[]): Promise<Set<string>>;
  };
};

const DAY = 24 * 60 * 60 * 1000;
const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

export function cleanDays(v: unknown, dflt: number): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 365 ? n : dflt;
}

const projectOf = (issueKey: string) => issueKey.slice(0, issueKey.indexOf("-"));

// Fails closed: no accountId or a lookup error means no project is browsable.
async function browsable(deps: ActionDeps, accountId: string | undefined, keys: string[]): Promise<Set<string>> {
  if (!accountId || !keys.length) return new Set();
  try {
    return await deps.jira.browsableProjectKeys(accountId, keys);
  } catch {
    return new Set();
  }
}

// Issue-level filter on top of the project filter. Fails closed: no accountId or a lookup error means no issue is browsable.
async function browsableIssues(deps: ActionDeps, accountId: string | undefined, keys: string[]): Promise<Set<string>> {
  if (!accountId || !keys.length) return new Set();
  try {
    return await deps.jira.browsableIssueKeys(accountId, [...new Set(keys)]);
  } catch {
    return new Set();
  }
}

// Reads only the projects the asking user can browse, then only the issues they can browse in them.
// Candidate projects come from the intercept list, or only `onlyProject` when given.
async function load(days: number, deps: ActionDeps, accountId: string | undefined, onlyProject?: string) {
  const to = deps.now();
  const from = new Date(to.getTime() - days * DAY);
  const candidates = await deps.store.listIntercepts(onlyProject);
  const projects = onlyProject ? [onlyProject] : [...new Set(candidates.map((i) => projectOf(i.issueKey)))];
  const ok = await browsable(deps, accountId, projects);
  const inProjects = candidates.filter((i) => ok.has(projectOf(i.issueKey)));
  const projectHops = (await Promise.all([...ok].map((k) => deps.store.listAllHops(k)))).flat();
  const visible = await browsableIssues(deps, accountId, [...inProjects.map((i) => i.issueKey), ...projectHops.map((h) => h.issueKey)]);
  const all = inProjects.filter((i) => visible.has(i.issueKey));
  const allHops = projectHops.filter((h) => visible.has(h.issueKey));
  const inR = (iso: string) => Date.parse(iso) >= from.getTime() && Date.parse(iso) <= to.getTime();
  const intercepts = all.filter((i) => inR(i.createdAt)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Chains and idle minutes use every hop of a ticket; the range only picks intercepts and feeds stats.
  return { intercepts, hops: allHops, stats: computeStats(all, allHops, { from, to }), from, to };
}

const hopsFor = (hops: Hop[], key: string) => hops.filter((h) => h.issueKey === key).sort((a, b) => a.at.localeCompare(b.at));

export async function listBounces(input: { days?: unknown }, deps: ActionDeps, accountId?: string): Promise<string> {
  const days = cleanDays(input?.days, 7);
  const { intercepts, hops } = await load(days, deps, accountId);
  if (!intercepts.length) return `No bounces in the last ${days} days.`;
  return intercepts
    .map((i) => `${i.issueKey}: ${chainOf(hopsFor(hops, i.issueKey)) || "no hops recorded"} — ${stateLabel(i)}`)
    .join("\n");
}

export async function teamPairStats(input: { days?: unknown }, deps: ActionDeps, accountId?: string): Promise<string> {
  const days = cleanDays(input?.days, 30);
  const { intercepts, stats } = await load(days, deps, accountId);
  if (!intercepts.length && !stats.worstPair) return `No data: no bounces or handoffs in the last ${days} days.`;
  return [
    ...summaryLines(stats, intercepts),
    `Most frequent handoff pair: ${worstPairLine(stats)}`,
    `Most frequent loop: ${loopPairLine(stats)}`,
  ].join("\n");
}

export async function getIntercept(input: { issueKey?: unknown }, deps: ActionDeps, accountId?: string): Promise<string> {
  const key = typeof input?.issueKey === "string" ? input.issueKey.trim() : "";
  if (!KEY_RE.test(key)) return "Invalid issue key.";
  const notFound = `No data: no intercept recorded for ${key}.`;
  // A project the user cannot browse answers exactly like a missing intercept.
  if (!(await browsable(deps, accountId, [projectOf(key)])).has(projectOf(key))) return notFound;
  const i = await deps.store.getIntercept(key);
  if (!i) return notFound;
  const p = i.proposal;
  // One check covers the issue itself and its evidence. A hidden issue answers like a missing intercept.
  const visible = await browsableIssues(deps, accountId, [key, ...p.evidence.map((e) => e.issueKey)]);
  if (!visible.has(key)) return notFound;
  const evidence = p.evidence.filter((e) => visible.has(e.issueKey));
  const hops = (await deps.store.listAllHops(projectOf(key))).filter((h) => h.issueKey === key).sort((a, b) => a.at.localeCompare(b.at));
  return [
    `${key}: ${chainOf(hops) || "no hops recorded"}`,
    `State: ${stateLabel(i)}`,
    `Proposal: ${p.keep ? `keep with current team` : p.team ? `route to ${p.team}` : "no proposal"} — ${p.why || "no reason recorded"}`,
    `Evidence: ${evidence.length ? evidence.map((e) => `${e.issueKey} (${e.team})`).join(", ") : "None"}`,
  ].join("\n");
}

function markdownToAdf(md: string) {
  const content = md.split("\n").filter((l) => l.trim()).map((l) =>
    l.startsWith("## ")
      ? { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: l.slice(3) }] }
      : toAdfParagraph(l.replace(/^- /, "• ")));
  return { type: "doc", version: 1, content };
}

export async function createExceptionBrief(input: { days?: unknown; issueKey?: unknown }, deps: ActionDeps, accountId?: string): Promise<string> {
  const issueKey = typeof input?.issueKey === "string" ? input.issueKey.trim() : "";
  if (!issueKey) return "Need an issue key to post the brief.";
  if (!KEY_RE.test(issueKey)) return "Invalid issue key.";
  const refusal = `You don't have permission to comment on ${issueKey}.`;
  if (!accountId) return refusal;
  let allowed = false;
  try {
    allowed = await deps.jira.hasIssuePermissions(issueKey, accountId, ["BROWSE_PROJECTS", "ADD_COMMENTS"]);
  } catch {
    allowed = false;
  }
  if (!allowed) return refusal;
  const days = cleanDays(input?.days, 30);
  // The brief is posted on one issue, whose readers may not see other projects: use only that issue's project.
  const { intercepts, hops, stats, from, to } = await load(days, deps, accountId, issueKey.slice(0, issueKey.lastIndexOf("-")));
  try {
    await deps.jira.postInternalComment(issueKey, markdownToAdf(exceptionBriefMarkdown(stats, intercepts, hops, { days, from, to })));
  } catch (e) {
    return `Could not post the brief to ${issueKey}: ${e instanceof Error ? e.message : String(e)}`;
  }
  return `Posted brief as internal comment on ${issueKey}.`;
}

// Forge wiring: lazy imports so Node tests never load @forge/*. Rovo passes inputs as top-level payload properties.
async function realDeps(): Promise<ActionDeps> {
  const [{ createStore, kvsAdapter }, jira] = await Promise.all([import("../store/records"), import("../jira/service")]);
  return { store: createStore(kvsAdapter()), now: () => new Date(), jira };
}
// The invoking user's accountId is context.principal.accountId (second handler argument), never an input.
const accountIdOf = (ctx: any): string | undefined => ctx?.principal?.accountId ?? ctx?.accountId;
const wire = <T>(fn: (input: T, deps: ActionDeps, accountId?: string) => Promise<string>) =>
  async (payload: T, ctx?: unknown): Promise<string> => fn(payload ?? ({} as T), await realDeps(), accountIdOf(ctx));

export const listBouncesHandler = wire(listBounces);
export const teamPairStatsHandler = wire(teamPairStats);
export const getInterceptHandler = wire(getIntercept);
export const createExceptionBriefHandler = wire(createExceptionBrief);
