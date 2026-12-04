import { toAdfParagraph } from "../jira/rest";
import { EXCEPTION_BRIEF_HEADER } from "./exception-brief";
import type { CustomerText, Fact, Hop, Team } from "../types";

const MAX_FACTS = 6;
const MAX_TEXT = 200;

type IssueLike = { description: string | null; created: string };
type CommentLike = { id: string; created: string; public: boolean; authorAccountId: string; text: string };

export const BRIEF_HEADER = "BounceBreak handoff brief";

/** Own output (handoff or exception brief) is never customer input; author is not checked because seeded customer comments are app-authored. */
export function customerInput(issue: IssueLike, comments: CommentLike[]): CustomerText[] {
  const items: CustomerText[] = comments
    .filter((c) => c.public && c.text.trim() !== "" && !c.text.trimStart().startsWith(BRIEF_HEADER) && !c.text.trimStart().startsWith(EXCEPTION_BRIEF_HEADER))
    .map((c) => ({ id: c.id, at: c.created, text: c.text, source: "comment" as const }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (issue.description && issue.description.trim() !== "") {
    items.push({ id: "description", at: issue.created, text: issue.description, source: "description" });
  }
  return items;
}

const STOP = new Set(["the", "and", "is", "was", "from", "with", "for", "not", "has", "have", "are"]);
const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t));

function supported(text: string, source: string): boolean {
  const want = tokens(text);
  if (want.length === 0) return false;
  const have = new Set(tokens(source));
  return want.filter((t) => have.has(t)).length * 2 >= want.length;
}

export function parseFacts(raw: string, input: CustomerText[]): Fact[] {
  try {
    const stripped = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const parsed: unknown = JSON.parse(stripped);
    if (!Array.isArray(parsed)) return [];
    const byId = new Map(input.map((i) => [i.id, i]));
    const facts: Fact[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const { text, sourceId } = item as { text?: unknown; sourceId?: unknown };
      if (typeof text !== "string" || text.trim() === "" || typeof sourceId !== "string") continue;
      const src = byId.get(sourceId);
      if (!src || !supported(text, src.text)) continue;
      facts.push({ text: text.trim(), sourceId, at: src.at });
      if (facts.length === MAX_FACTS) break;
    }
    return facts;
  } catch {
    return [];
  }
}

export function verbatimFacts(input: CustomerText[]): Fact[] {
  return input.slice(0, MAX_FACTS).map((i) => ({ text: i.text.slice(0, MAX_TEXT), sourceId: i.id, at: i.at }));
}

const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16);

export function briefAdf(args: { hops: Hop[]; routedTo: Team; facts: Fact[]; kind: "ai" | "verbatim"; proposalWhy: string }) {
  const { hops, routedTo, facts, kind, proposalWhy } = args;
  const heading = (text: string) => ({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text }] });
  const chain = hops.length ? [hops[0].from, ...hops.map((h) => h.to)].join(" → ") : "";
  const content: object[] = [heading(BRIEF_HEADER)];
  if (chain) content.push(toAdfParagraph(chain));
  content.push(toAdfParagraph(`Routed to ${routedTo} — ${proposalWhy}`));
  if (kind === "ai") {
    content.push(heading("Customer already answered (don't re-ask)"), toAdfParagraph("AI-extracted"));
  } else {
    content.push(heading("Customer said (verbatim)"));
  }
  for (const f of facts) {
    const source = f.sourceId === "description" ? "description" : "comment";
    content.push(toAdfParagraph(`${f.text} (${source} ${hhmm(f.at)})`));
  }
  return { version: 1, type: "doc", content };
}
