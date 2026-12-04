import api, { route } from "@forge/api";
import { jsonOrThrow } from "./rest.ts";
import { normalizeTeam } from "../bounce/hops.ts";
import { createStore, kvsAdapter } from "../store/records.ts";
import type { HistoryTicket, Team } from "../types.ts";

type IssueContext = {
  requestType: string | null;
  issueType: string;
  projectKey: string;
  resolved: boolean;
  currentTeam: Team | null;
  description: string | null;
  created: string;
};

const asApp = () => api.asApp();

async function fieldInfo(): Promise<{ id: string; mode: "forge" | "select" } | null> {
  const store = createStore(kvsAdapter());
  const cfg = await store.getConfig();
  return cfg.fieldId ? { id: cfg.fieldId, mode: cfg.fieldMode ?? "forge" } : null;
}

const teamOf = (v: unknown): Team | null => {
  if (typeof v === "string") return normalizeTeam(v);
  if (v && typeof v === "object" && typeof (v as { value?: unknown }).value === "string") {
    return normalizeTeam((v as { value: string }).value);
  }
  return null;
};

const adfText = (node: unknown): string => {
  if (!node || typeof node !== "object") return "";
  const n = node as { text?: string; content?: unknown[] };
  if (typeof n.text === "string") return n.text;
  return (n.content ?? []).map(adfText).join(" ").trim();
};

export async function getIssueContext(issueKey: string): Promise<IssueContext> {
  const fi = await fieldInfo();
  const fields = ["issuetype", "project", "resolutiondate", "description", "created", ...(fi ? [fi.id] : [])];
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields.join(",")}`);
  const issue = (await jsonOrThrow(res, "get issue")) as { fields: Record<string, any> };
  const f = issue.fields;

  let requestType: string | null = null;
  const sd = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}`);
  if (sd.ok) requestType = ((await sd.json()) as { requestType?: { name?: string } }).requestType?.name ?? null;

  return {
    requestType,
    issueType: f.issuetype?.name ?? "",
    projectKey: f.project?.key ?? issueKey.split("-")[0],
    resolved: Boolean(f.resolutiondate),
    currentTeam: fi ? teamOf(f[fi.id]) : null,
    description: f.description ? adfText(f.description) || null : null,
    created: f.created ?? "",
  };
}

export async function searchHistory(projectKey: string, fieldId: string): Promise<HistoryTicket[]> {
  const res = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND resolution IS NOT EMPTY AND "${fieldId}" IS NOT EMPTY ORDER BY resolutiondate DESC`,
      maxResults: 50,
      fields: ["issuetype", "resolutiondate", fieldId],
    }),
  });
  const data = (await jsonOrThrow(res, "search history")) as { issues?: Array<{ key: string; fields: Record<string, any> }> };
  const out: HistoryTicket[] = [];
  for (const i of data.issues ?? []) {
    const finalTeam = teamOf(i.fields[fieldId]);
    if (!finalTeam || !i.fields.resolutiondate) continue;
    const rtField = Object.values(i.fields).find((v) => v && typeof v === "object" && typeof (v as any).requestType?.name === "string") as
      | { requestType: { name: string } }
      | undefined;
    out.push({
      issueKey: i.key,
      requestType: rtField?.requestType.name ?? null,
      issueType: i.fields.issuetype?.name ?? "",
      finalTeam,
      resolvedAt: i.fields.resolutiondate,
    });
  }
  return out;
}

export async function findOwningTeamFieldId(mode: "forge" | "select" = "forge"): Promise<string | null> {
  const store = createStore(kvsAdapter());
  const cfg = await store.getConfig();
  if (cfg.fieldId && (cfg.fieldMode ?? "forge") === mode) return cfg.fieldId;
  const res = await asApp().requestJira(route`/rest/api/3/field`);
  const fields = (await jsonOrThrow(res, "list fields")) as Array<{ id: string; name: string; schema?: { custom?: string } }>;
  const match = fields.find((f) =>
    mode === "forge" ? f.schema?.custom?.endsWith("/static/owning-team") : f.name === "Owning team",
  );
  if (!match) return null;
  await store.setConfig({ fieldId: match.id, fieldMode: mode });
  return match.id;
}
