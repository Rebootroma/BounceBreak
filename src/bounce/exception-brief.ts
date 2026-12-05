import { idleMinutes, type Stats } from "./stats";
import type { Hop, Intercept } from "../types";

const list = (keys: string[]) => (keys.length ? keys.join(", ") : "None");

export function chainOf(hops: Hop[]): string {
  if (!hops.length) return "";
  return [hops[0].from, ...hops.map((h) => h.to)].join(" → ");
}

// Every line carrying a number also carries the issue keys behind it.
export function summaryLines(stats: Stats, intercepts: Intercept[]): string[] {
  const keys = (f: (i: Intercept) => boolean) => intercepts.filter(f).map((i) => i.issueKey);
  return [
    `- Caught: ${stats.caught} (${list(keys(() => true))})`,
    `- Routed: ${stats.prevented} (${list(keys((i) => i.state === "prevented" || i.state === "prevented-manual"))})`,
    `- Dismissed: ${stats.dismissed} (${list(keys((i) => i.state === "dismissed"))})`,
    `- Re-bounced after decision: ${stats.rebounced} (${list(keys((i) => i.rebounces > 0))})`,
    `- Still open: ${stats.open.length} (${list(stats.open)})`,
  ];
}

export function worstPairLine(stats: Stats): string {
  const p = stats.worstPair;
  return p ? `${p.a} ↔ ${p.b}: ${p.count} hops (${list(p.issueKeys)})` : "None";
}

export function loopPairLine(stats: Stats): string {
  const p = stats.loopPair;
  return p ? `${p.a} ↔ ${p.b}: ${p.count} ${p.count === 1 ? "loop" : "loops"} (${list(p.issueKeys)})` : "None";
}

export const EXCEPTION_BRIEF_HEADER = "BounceBreak handoff exception brief";
/** Headers of earlier versions; comments that start with them are still the app's own output. */
export const LEGACY_EXCEPTION_BRIEF_HEADERS: readonly string[] = ["BounceBreak SLA exception brief"];

export type BriefWindow = { days: number; from: Date; to: Date };

const utcDate = (d: Date) => d.toISOString().slice(0, 10);

export function windowLine(w: BriefWindow): string {
  return `Window: ${utcDate(w.from)} to ${utcDate(w.to)} UTC (last ${w.days} days)`;
}

export function exceptionBriefMarkdown(
  stats: Stats, intercepts: Intercept[], hops: Hop[], win: BriefWindow,
): string {
  const chains = intercepts.map((i) => {
    const h = hops.filter((x) => x.issueKey === i.issueKey).sort((a, b) => a.at.localeCompare(b.at));
    if (!h.length) return `- ${i.issueKey}: no hops recorded`;
    const idle = idleMinutes(h);
    return `- ${i.issueKey}: ${chainOf(h)}${idle.length ? ` — time between handoffs: ${idle.map((m) => `${m} min`).join(", ")}` : ""}`;
  });
  const keysIn = (f: (i: Intercept) => boolean) => intercepts.filter(f).map((i) => i.issueKey);
  return [
    `## ${EXCEPTION_BRIEF_HEADER}`,
    windowLine(win),
    "## Summary",
    ...summaryLines(stats, intercepts),
    "",
    "## Handoff chains",
    ...(chains.length ? chains : ["None"]),
    "",
    "## Most frequent handoff pair",
    worstPairLine(stats),
    "",
    "## Most frequent loop",
    loopPairLine(stats),
    "",
    "## Routed vs dismissed",
    `- Routed: ${list(keysIn((i) => i.state === "prevented" || i.state === "prevented-manual"))}`,
    `- Dismissed: ${list(keysIn((i) => i.state === "dismissed"))}`,
    "",
  ].join("\n");
}
