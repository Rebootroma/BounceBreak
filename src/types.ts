export type Team = string;
export type Hop = { id: string; issueKey: string; from: Team; to: Team; actorAccountId: string | null; at: string };
export type InterceptState = "open" | "prevented" | "prevented-manual" | "dismissed";
export type Evidence = { issueKey: string; team: Team; resolvedAt: string };
export type Proposal = { team: Team | null; keep: boolean; why: string; evidence: Evidence[]; evidenceTotal?: number };
export type Intercept = {
  issueKey: string; state: InterceptState; proposal: Proposal; createdAt: string;
  decidedAt?: string; routedTo?: Team; briefKind?: "ai" | "verbatim"; rebounces: number;
  /** Set on accept/pick: false when the handoff brief comment could not be posted (the routing still happened). */
  briefPosted?: boolean;
};
export type HistoryTicket = { issueKey: string; requestType: string | null; issueType: string; finalTeam: Team; resolvedAt: string };
export type CustomerText = { id: string; at: string; text: string; source: "description" | "comment" };
export type Fact = { text: string; sourceId: string; at: string };
export const TEAMS: readonly Team[] = ["Network", "Desktop", "Identity", "Access"];
