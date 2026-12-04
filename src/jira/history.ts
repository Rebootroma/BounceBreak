import { normalizeTeam } from "../bounce/hops";
import type { HistoryTicket, Team } from "../types";

export type RawIssue = { key: string; fields: Record<string, unknown> };

export const teamOf = (v: unknown): Team | null => {
  if (typeof v === "string") return normalizeTeam(v);
  if (v && typeof v === "object" && typeof (v as { value?: unknown }).value === "string") {
    return normalizeTeam((v as { value: string }).value);
  }
  return null;
};

export const requestTypeName = (v: unknown): string | null => {
  const name = (v as { requestType?: { name?: unknown } } | null | undefined)?.requestType?.name;
  return typeof name === "string" ? name : null;
};

export const jqlField = (fieldId: string): string => {
  const m = /^customfield_(\d+)$/.exec(fieldId);
  return m ? `cf[${m[1]}]` : `"${fieldId}"`;
};

export function mapHistoryIssues(
  issues: RawIssue[],
  fieldId: string,
  requestTypeFieldId: string | null,
): HistoryTicket[] {
  const out: HistoryTicket[] = [];
  for (const i of issues) {
    const finalTeam = teamOf(i.fields[fieldId]);
    const resolvedAt = i.fields.resolutiondate ?? i.fields.statuscategorychangedate;
    if (!finalTeam || typeof resolvedAt !== "string") continue;
    const rt = requestTypeFieldId ? requestTypeName(i.fields[requestTypeFieldId]) : null;
    out.push({
      issueKey: i.key,
      requestType: rt,
      issueType: (i.fields.issuetype as { name?: string } | undefined)?.name ?? "",
      finalTeam,
      resolvedAt,
    });
  }
  return out;
}
