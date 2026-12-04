import { computeStats } from "../bounce/stats.ts";
import { chainOf, exceptionBriefMarkdown, summaryLines, worstPairLine } from "../bounce/exception-brief.ts";
import { toAdfParagraph } from "../jira/rest.ts";
import type { Hop, Intercept } from "../types.ts";

export type ActionDeps = {
  store: { listIntercepts(): Promise<Intercept[]>; listAllHops(): Promise<Hop[]>; getIntercept(k: string): Promise<Intercept | undefined> };
  now: () => Date;
  jira: {
    postInternalComment(issueKey: string, adf: object): Promise<void>;
    findSpaceId(spaceKey: string): Promise<string | null>;
    createConfluencePage(spaceId: string, title: string, storageXhtml: string): Promise<string>;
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

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function markdownToStorage(md: string): string {
  const out: string[] = [];
  let inList = false;
  const close = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const line of md.split("\n")) {
    if (line.startsWith("- ")) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${esc(line.slice(2))}</li>`);
      continue;
    }
    close();
    if (line.startsWith("## ")) out.push(`<h2>${esc(line.slice(3))}</h2>`);
    else if (line.trim()) out.push(`<p>${esc(line)}</p>`);
  }
  close();
  return out.join("");
}

function markdownToAdf(md: string) {
  const content = md.split("\n").filter((l) => l.trim()).map((l) =>
    l.startsWith("## ")
      ? { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: l.slice(3) }] }
      : toAdfParagraph(l.replace(/^- /, "• ")));
  return { type: "doc", version: 1, content };
}

export async function createExceptionBrief(
  input: { days?: unknown; spaceKey?: unknown; issueKey?: unknown },
  deps: ActionDeps,
): Promise<string> {
  const spaceKey = typeof input?.spaceKey === "string" ? input.spaceKey.trim() : "";
  const issueKey = typeof input?.issueKey === "string" ? input.issueKey.trim() : "";
  if (!spaceKey && !issueKey) return "Need a Confluence space key or an issue key to post the brief.";
  if (issueKey && !KEY_RE.test(issueKey)) return "Invalid issue key.";
  const days = cleanDays(input?.days, 30);
  const { intercepts, hops, stats } = await load(days, deps);
  const md = exceptionBriefMarkdown(stats, intercepts, hops, days);

  let prefix = "";
  if (spaceKey) {
    let spaceId: string | null = null;
    try {
      spaceId = await deps.jira.findSpaceId(spaceKey);
    } catch {
      spaceId = null;
    }
    if (spaceId) {
      const title = `BounceBreak SLA exception brief — ${deps.now().toISOString().slice(0, 10)}`;
      try {
        const url = await deps.jira.createConfluencePage(spaceId, title, markdownToStorage(md));
        return `Created Confluence page: ${url}`;
      } catch (e) {
        if (!issueKey) return `Could not create the Confluence page (${e instanceof Error ? e.message : String(e)}).`;
        prefix = "Confluence page not created; ";
      }
    } else if (!issueKey) {
      return `Confluence space ${spaceKey} not found. Give an issue key to post the brief as a comment instead.`;
    }
  }
  await deps.jira.postInternalComment(issueKey, markdownToAdf(md));
  return `${prefix}Posted brief as internal comment on ${issueKey}.`;
}

// Forge wiring: lazy imports so Node tests never load @forge/*. Rovo passes inputs as top-level payload properties.
async function realDeps(): Promise<ActionDeps> {
  const [{ createStore, kvsAdapter }, jira] = await Promise.all([import("../store/records.ts"), import("../jira/service.ts")]);
  return { store: createStore(kvsAdapter()), now: () => new Date(), jira };
}
const wire = <T>(fn: (input: T, deps: ActionDeps) => Promise<string>) =>
  async (payload: T): Promise<string> => fn(payload ?? ({} as T), await realDeps());

export const listBouncesHandler = wire(listBounces);
export const teamPairStatsHandler = wire(teamPairStats);
export const getInterceptHandler = wire(getIntercept);
export const createExceptionBriefHandler = wire(createExceptionBrief);
