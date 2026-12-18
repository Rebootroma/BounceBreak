import type { Evidence, HistoryTicket, Hop, Proposal, Team } from "../types";

const DAY_MS = 86400000;
const MAX_EVIDENCE = 5;
/** Mirrors the maxResults of searchHistory: the sample is the project's latest resolved tickets. */
export const HISTORY_SAMPLE = 50;

/** evidenceTotal: how many matching tickets the picked team resolved; evidence holds at most 5 of them. */
export type RankedProposal = Proposal & { evidenceTotal?: number };

export function closedAgo(days: number): string {
  if (days <= 0) return "today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export function proposeOwner(input: {
  history: HistoryTicket[];
  requestType: string | null;
  issueType: string;
  hops: Hop[];
  currentTeam: Team;
  now: Date;
}): RankedProposal {
  const { history, requestType, issueType, hops, currentTeam, now } = input;
  let candidates = requestType === null ? [] : history.filter((h) => h.requestType === requestType);
  let label = requestType ?? issueType;
  let fallback: string | null = null;
  if (candidates.length === 0) {
    candidates = history.filter((h) => h.issueType === issueType);
    label = issueType;
    fallback = requestType === null ? "same issue type; the ticket has no request type" : "same issue type; no request-type history";
  }
  if (candidates.length === 0) return { team: null, keep: false, why: "No history — pick manually", evidence: [] };

  const scores = new Map<Team, number>();
  const counts = new Map<Team, number>();
  for (const c of candidates) {
    const ageDays = Math.max(0, (now.getTime() - Date.parse(c.resolvedAt)) / DAY_MS);
    scores.set(c.finalTeam, (scores.get(c.finalTeam) ?? 0) + 1 / (1 + ageDays / 30));
    counts.set(c.finalTeam, (counts.get(c.finalTeam) ?? 0) + 1);
  }

  const left = new Set(hops.map((h) => h.from));
  left.delete(currentTeam);
  const best = (pool: [Team, number][]) => pool.reduce((a, b) => (b[1] > a[1] ? b : a));
  const all = [...scores.entries()];
  const allowed = all.filter(([t]) => !left.has(t));
  if (allowed.length === 0) {
    // Never propose a team the ticket already left; the agent picks instead.
    const names = all.map(([t]) => t).join(", ");
    return { team: null, keep: false, why: `No eligible team — pick manually (the ticket already left ${names})`, evidence: [] };
  }
  const top = best(allowed);
  // Epsilon absorbs float summation order, so a tie gives the same answer whatever order history arrives in.
  if (allowed.filter(([, s]) => top[1] - s < 1e-9).length > 1) {
    return { team: null, keep: false, why: "No clear owner — tied evidence, pick manually", evidence: [] };
  }
  const picked = top[0];
  const unrestricted = best(all)[0];

  const newestFirst = [...candidates].sort((a, b) => Date.parse(b.resolvedAt) - Date.parse(a.resolvedAt));
  // Counts cover the same candidate set the pick was scored on.
  const n = counts.get(picked) ?? 0;
  const m = candidates.length;
  // m includes teams the ticket left, so skipping them cannot inflate a weak match into a majority.
  if (n < 2 || 2 * n < m) {
    const basis = fallback ?? "same request type";
    return { team: null, keep: false, why: `No clear owner — pick manually (top eligible team resolved ${n} of ${m}, ${basis})`, evidence: [] };
  }
  const mine = newestFirst.filter((c) => c.finalTeam === picked);
  const evidence: Evidence[] = mine
    .slice(0, MAX_EVIDENCE)
    .map((c) => ({ issueKey: c.issueKey, team: c.finalTeam, resolvedAt: c.resolvedAt }));

  const source = [fallback, `from the project's ${HISTORY_SAMPLE} latest resolved`].filter(Boolean).join("; ");
  const skipped = unrestricted !== picked && left.has(unrestricted) ? ` (${unrestricted} skipped: the ticket already left it)` : "";
  // Recency weighting decided the pick when another eligible team has at least as many matches.
  const weighted = allowed.some(([t]) => t !== picked && (counts.get(t) ?? 0) >= n);
  const latestDays = Math.floor(Math.max(0, now.getTime() - Date.parse(mine[0].resolvedAt)) / DAY_MS);
  const weighting = weighted ? ` — ranked first after weighting recent resolutions; its latest match closed ${closedAgo(latestDays)}` : "";

  return {
    team: picked,
    keep: picked === currentTeam,
    why: `${picked} resolved ${n} of ${m} matching "${label}" tickets (${source})${skipped}${weighting}`,
    evidence,
    evidenceTotal: n,
  };
}
