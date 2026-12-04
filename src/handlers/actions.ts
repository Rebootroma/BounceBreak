import { computeStats } from "../bounce/stats";
import { chainOf, exceptionBriefMarkdown, summaryLines, worstPairLine } from "../bounce/exception-brief";
import { toAdfParagraph } from "../jira/rest";
import type { Hop, Intercept } from "../types";

export type ActionDeps = {
  store: { listIntercepts(): Promise<Intercept[]>; listAllHops(): Promise<Hop[]>; getIntercept(k: string): Promise<Intercept | undefined> };
  now: () => Date;
  jira: {
    postInternalComment(issueKey: string, adf: object): Promise<void>;
  };
};

const DAY = 24 * 60 * 60 * 1000;
const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

export function cleanDays(v: unknown, dflt: number): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 365 ? n : dflt;
}

async function load(days: number, deps: ActionDeps) {
  const to = deps.now();
  const from = new Date(to.getTime() - days * DAY);
  const [all, allHops] = await Promise.all([deps.store.listIntercepts(), deps.store.listAllHops()]);
  const inR = (iso: string) => Date.parse(iso) >= from.getTime() && Date.parse(iso) <= to.getTime();
  const intercepts = all.filter((i) => inR(i.createdAt)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Chains and idle minutes use every hop of a ticket; the range only picks intercepts and feeds stats.
  return { intercepts, hops: allHops, stats: computeStats(all, allHops, { from, to }) };
}

const hopsFor = (hops: Hop[], key: string) => hops.filter((h) => h.issueKey === key).sort((a, b) => a.at.localeCompare(b.at));

export async function listBounces(input: { days?: unknown }, deps: ActionDeps): Promise<string> {
  const days = cleanDays(input?.days, 7);
  const { intercepts, hops } = await load(days, deps);
  if (!intercepts.length) return `No bounces in the last ${days} days.`;
  return intercepts
    .map((i) => `${i.issueKey}: ${chainOf(hopsFor(hops, i.issueKey)) || "no hops recorded"} — ${i.state}`)
    .join("\n");
}

export async function teamPairStats(input: { days?: unknown }, deps: ActionDeps): Promise<string> {
  const days = cleanDays(input?.days, 30);
  const { intercepts, stats } = await load(days, deps);
  if (!intercepts.length && !stats.worstPair) return `No data: no bounces or handoffs in the last ${days} days.`;
  return [...summaryLines(stats, intercepts), `Worst team pair: ${worstPairLine(stats)}`].join("\n");
}

export async function getIntercept(input: { issueKey?: unknown }, deps: ActionDeps): Promise<string> {
  const key = typeof input?.issueKey === "string" ? input.issueKey.trim() : "";
  if (!KEY_RE.test(key)) return "Invalid issue key.";
  const i = await deps.store.getIntercept(key);
  if (!i) return `No data: no intercept recorded for ${key}.`;
  const hops = (await deps.store.listAllHops()).filter((h) => h.issueKey === key).sort((a, b) => a.at.localeCompare(b.at));
  const p = i.proposal;
  return [
    `${key}: ${chainOf(hops) || "no hops recorded"}`,
    `State: ${i.state}`,
    `Proposal: ${p.keep ? `keep with current team` : p.team ? `route to ${p.team}` : "no proposal"} — ${p.why || "no reason recorded"}`,
    `Evidence: ${p.evidence.length ? p.evidence.map((e) => `${e.issueKey} (${e.team})`).join(", ") : "None"}`,
  ].join("\n");
}

function markdownToAdf(md: string) {
  const content = md.split("\n").filter((l) => l.trim()).map((l) =>
    l.startsWith("## ")
      ? { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: l.slice(3) }] }
      : toAdfParagraph(l.replace(/^- /, "• ")));
  return { type: "doc", version: 1, content };
}

export async function createExceptionBrief(input: { days?: unknown; issueKey?: unknown }, deps: ActionDeps): Promise<string> {
  const issueKey = typeof input?.issueKey === "string" ? input.issueKey.trim() : "";
  if (!issueKey) return "Need an issue key to post the brief.";
  if (!KEY_RE.test(issueKey)) return "Invalid issue key.";
  const days = cleanDays(input?.days, 30);
  const { intercepts, hops, stats } = await load(days, deps);
  await deps.jira.postInternalComment(issueKey, markdownToAdf(exceptionBriefMarkdown(stats, intercepts, hops, days)));
  return `Posted brief as internal comment on ${issueKey}.`;
}

// Forge wiring: lazy imports so Node tests never load @forge/*. Rovo passes inputs as top-level payload properties.
async function realDeps(): Promise<ActionDeps> {
  const [{ createStore, kvsAdapter }, jira] = await Promise.all([import("../store/records"), import("../jira/service")]);
  return { store: createStore(kvsAdapter()), now: () => new Date(), jira };
}
const wire = <T>(fn: (input: T, deps: ActionDeps) => Promise<string>) =>
  async (payload: T): Promise<string> => fn(payload ?? ({} as T), await realDeps());

export const listBouncesHandler = wire(listBounces);
export const teamPairStatsHandler = wire(teamPairStats);
export const getInterceptHandler = wire(getIntercept);
export const createExceptionBriefHandler = wire(createExceptionBrief);
