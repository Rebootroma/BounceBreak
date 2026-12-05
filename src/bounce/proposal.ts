import type { Evidence, HistoryTicket, Hop, Proposal, Team } from "../types";

const DAY_MS = 86400000;

export function proposeOwner(input: {
  history: HistoryTicket[];
  requestType: string | null;
  issueType: string;
  hops: Hop[];
  currentTeam: Team;
  now: Date;
}): Proposal {
  const { history, requestType, issueType, hops, currentTeam, now } = input;
  let candidates = requestType === null ? [] : history.filter((h) => h.requestType === requestType);
  let label = requestType ?? issueType;
  if (candidates.length === 0) {
    candidates = history.filter((h) => h.issueType === issueType);
    label = issueType;
  }
  if (candidates.length === 0) return { team: null, keep: false, why: "No history — pick manually", evidence: [] };

  const scores = new Map<Team, number>();
  for (const c of candidates) {
    const ageDays = Math.max(0, (now.getTime() - Date.parse(c.resolvedAt)) / DAY_MS);
    scores.set(c.finalTeam, (scores.get(c.finalTeam) ?? 0) + 1 / (1 + ageDays / 30));
  }

  const left = new Set(hops.map((h) => h.from));
  left.delete(currentTeam);
  const best = (pool: [Team, number][]) => pool.reduce((a, b) => (b[1] > a[1] ? b : a));
  const all = [...scores.entries()];
  const allowed = all.filter(([t]) => !left.has(t));
  const picked = best(allowed.length > 0 ? allowed : all)[0];
  const unrestricted = best(all)[0];

  const newestFirst = [...candidates].sort((a, b) => Date.parse(b.resolvedAt) - Date.parse(a.resolvedAt));
  // Counts cover the same candidate set the pick was scored on.
  const n = candidates.filter((c) => c.finalTeam === picked).length;
  const m = candidates.length;
  const evidence: Evidence[] = newestFirst
    .filter((c) => c.finalTeam === picked)
    .slice(0, 5)
    .map((c) => ({ issueKey: c.issueKey, team: c.finalTeam, resolvedAt: c.resolvedAt }));

  const skipped = unrestricted !== picked && left.has(unrestricted) ? ` (${unrestricted} skipped: the ticket already left it)` : "";

  return {
    team: picked,
    keep: picked === currentTeam,
    why: `${picked} resolved ${n} of last ${m} "${label}"${skipped}`,
    evidence,
  };
}
