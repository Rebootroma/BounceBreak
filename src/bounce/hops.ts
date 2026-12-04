import { TEAMS } from "../types.ts";
import type { Hop, Team } from "../types.ts";

type HopEvent = {
  changelog?: { id?: string; items?: Array<{ fieldId: string; from: string | null; to: string | null }> };
  issue: { id: string; key: string; fields: { updated?: string } };
  atlassianId?: string;
  selfGenerated?: boolean;
};

export function normalizeTeam(raw: string | null): Team | null {
  if (raw === null) return null;
  const v = raw.trim().toLowerCase();
  return TEAMS.find((t) => t.toLowerCase() === v) ?? null;
}

export function hopId(issueId: string, at: string, from: string, to: string, changelogId?: string): string {
  return changelogId ?? `${issueId}:${at}:${from}>${to}`;
}

export function extractHop(event: HopEvent, fieldId: string): Hop | null {
  if (event.selfGenerated) return null;
  const item = event.changelog?.items?.find((i) => i.fieldId === fieldId);
  if (!item) return null;
  const from = normalizeTeam(item.from);
  const to = normalizeTeam(item.to);
  if (!from || !to || from === to) return null;
  const at = event.issue.fields.updated ?? new Date().toISOString();
  return {
    id: hopId(event.issue.id, at, from, to, event.changelog?.id),
    issueKey: event.issue.key,
    from,
    to,
    actorAccountId: event.atlassianId ?? null,
    at,
  };
}
