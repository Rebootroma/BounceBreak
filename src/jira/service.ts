import api, { route } from "@forge/api";
import { jsonOrThrow } from "./rest.ts";
import { mapHistoryIssues, teamOf, type RawIssue } from "./history.ts";
import { createStore, kvsAdapter, type Config } from "../store/records.ts";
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

type RtConfig = Config & { requestTypeFieldId?: string };

async function findRequestTypeFieldId(): Promise<string | null> {
  const store = createStore(kvsAdapter());
  const cached = ((await store.getConfig()) as RtConfig).requestTypeFieldId;
  if (cached) return cached;
  const res = await asApp().requestJira(route`/rest/api/3/field`);
  const fields = (await jsonOrThrow(res, "list fields")) as Array<{ id: string; schema?: { custom?: string } }>;
  const match = fields.find((f) => f.schema?.custom?.endsWith("sd-customer-request"));
  if (!match) return null;
  await store.setConfig({ requestTypeFieldId: match.id } as RtConfig);
  return match.id;
}

export async function searchHistory(projectKey: string, fieldId: string): Promise<HistoryTicket[]> {
  const rtId = await findRequestTypeFieldId();
  const res = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND resolution IS NOT EMPTY AND "${fieldId}" IS NOT EMPTY ORDER BY resolutiondate DESC`,
      maxResults: 50,
      fields: ["issuetype", "resolutiondate", fieldId, ...(rtId ? [rtId] : [])],
    }),
  });
  const data = (await jsonOrThrow(res, "search history")) as { issues?: RawIssue[] };
  return mapHistoryIssues(data.issues ?? [], fieldId, rtId);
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
