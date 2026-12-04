import api, { route } from "@forge/api";
import { jsonOrThrow } from "./rest";
import { pickResolveTransition, type RawTransition } from "../seed/run";
import { mapHistoryIssues, teamOf, type RawIssue } from "./history";
import { createStore, kvsAdapter, type Config } from "../store/records";
import type { HistoryTicket, Team } from "../types";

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

type Comment = { id: string; created: string; public: boolean; authorAccountId: string; text: string };

export async function getComments(issueKey: string): Promise<Comment[]> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}/comment?limit=100`);
  if (res.status === 404) {
    // No request type (e.g. seeded while request types were missing): the servicedesk endpoint 404s, the platform one works.
    const pr = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100`);
    const pd = (await jsonOrThrow(pr, "get comments")) as {
      comments?: Array<{ id: string; created?: string; author?: { accountId?: string }; body?: unknown; jsdPublic?: boolean }>;
    };
    return (pd.comments ?? []).map((c) => ({
      id: String(c.id),
      created: c.created ?? "",
      public: c.jsdPublic !== false,
      authorAccountId: c.author?.accountId ?? "",
      text: typeof c.body === "string" ? c.body : adfText(c.body),
    }));
  }
  const data = (await jsonOrThrow(res, "get comments")) as {
    values?: Array<{ id: string; created?: { iso8601?: string }; public: boolean; author?: { accountId?: string }; body?: string }>;
  };
  return (data.values ?? []).map((c) => ({
    id: String(c.id),
    created: c.created?.iso8601 ?? "",
    public: Boolean(c.public),
    authorAccountId: c.author?.accountId ?? "",
    text: c.body ?? "",
  }));
}

export async function getAppAccountId(): Promise<string | null> {
  const store = createStore(kvsAdapter());
  const cached = ((await store.getConfig()) as Config & { appAccountId?: string }).appAccountId;
  if (cached) return cached;
  const res = await asApp().requestJira(route`/rest/api/3/myself`);
  const me = (await jsonOrThrow(res, "get app account")) as { accountId?: string };
  if (!me.accountId) return null;
  await store.setConfig({ appAccountId: me.accountId } as Config);
  return me.accountId;
}

export async function setOwningTeam(issueKey: string, fieldId: string, team: Team): Promise<void> {
  const cfg = await createStore(kvsAdapter()).getConfig();
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if ((cfg.fieldMode ?? "forge") === "select") {
    const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ fields: { [fieldId]: { value: team } } }),
    });
    if (!res.ok) await jsonOrThrow(res, "set owning team");
    return;
  }
  const idRes = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  const { id } = (await jsonOrThrow(idRes, "get issue id")) as { id: string };
  const res = await asApp().requestJira(route`/rest/api/3/app/field/${fieldId}/value`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ updates: [{ issueIds: [Number(id)], value: team }] }),
  });
  if (!res.ok) await jsonOrThrow(res, "set owning team");
}

export async function postInternalComment(issueKey: string, adf: object): Promise<void> {
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ body: adf, properties: [{ key: "sd.public.comment", value: { internal: true } }] }),
  });
  await jsonOrThrow(res, "post internal comment");
}

// ---- Seed I/O (used by src/seed/run.ts) ----

const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json" };
const SEED_LABEL = "bouncebreak-seed";
const paragraphAdf = (text: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** Checks (asApp) whether accountId holds ADMINISTER_PROJECTS on the project. Fails closed on empty accountId. */
export async function isProjectAdmin(projectKey: string, accountId: string): Promise<boolean> {
  if (!accountId) return false;
  const pRes = await asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
  const projectId = Number(((await jsonOrThrow(pRes, "get project")) as { id: string }).id);
  const res = await asApp().requestJira(route`/rest/api/3/permissions/check`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      accountId,
      projectPermissions: [{ permissions: ["ADMINISTER_PROJECTS"], projects: [projectId] }],
    }),
  });
  const data = (await jsonOrThrow(res, "check permissions")) as {
    projectPermissions?: Array<{ permission?: string; projects?: number[] }>;
  };
  return Boolean(
    data.projectPermissions?.some((pp) => pp.permission === "ADMINISTER_PROJECTS" && pp.projects?.includes(projectId)),
  );
}

export async function getSeedFieldMode(): Promise<"forge" | "select"> {
  return (await createStore(kvsAdapter()).getConfig()).fieldMode ?? "forge";
}

export async function saveSeedConfig(c: Config): Promise<void> {
  await createStore(kvsAdapter()).setConfig(c);
}

export async function ensureOwningTeamField(mode: "forge" | "select", options: readonly Team[]): Promise<string> {
  const existing = await findOwningTeamFieldId(mode);
  if (mode === "forge") {
    if (!existing) throw new Error("Owning team field not found — is the app installed on this site?");
    return existing;
  }
  let id = existing;
  if (!id) {
    const res = await asApp().requestJira(route`/rest/api/3/field`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        name: "Owning team",
        description: "Team that owns this request (BounceBreak)",
        type: "com.atlassian.jira.plugin.system.customfieldtypes:select",
        searcherKey: "com.atlassian.jira.plugin.system.customfieldtypes:multiselectsearcher",
      }),
    });
    id = ((await jsonOrThrow(res, "create field")) as { id: string }).id;
  }
  const ctxRes = await asApp().requestJira(route`/rest/api/3/field/${id}/context`);
  const ctx = ((await jsonOrThrow(ctxRes, "list field contexts")) as { values?: Array<{ id: string }> }).values?.[0]?.id;
  if (!ctx) throw new Error("Owning team field has no context");
  const optRes = await asApp().requestJira(route`/rest/api/3/field/${id}/context/${ctx}/option`);
  const have = new Set(
    ((await jsonOrThrow(optRes, "list options")) as { values?: Array<{ value: string }> }).values?.map((o) => o.value),
  );
  const missing = options.filter((o) => !have.has(o));
  if (missing.length) {
    const res = await asApp().requestJira(route`/rest/api/3/field/${id}/context/${ctx}/option`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ options: missing.map((value) => ({ value })) }),
    });
    await jsonOrThrow(res, "create options");
  }
  await createStore(kvsAdapter()).setConfig({ fieldId: id, fieldMode: "select" });
  return id;
}

export async function ensureFieldOnScreens(projectKey: string, fieldId: string): Promise<void> {
  const pRes = await asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
  const { id: projectId } = (await jsonOrThrow(pRes, "get project")) as { id: string };
  const itssRes = await asApp().requestJira(route`/rest/api/3/issuetypescreenscheme/project?projectId=${projectId}`);
  const itss = ((await jsonOrThrow(itssRes, "get issue type screen scheme")) as {
    values?: Array<{ issueTypeScreenScheme?: { id: string } }>;
  }).values?.[0]?.issueTypeScreenScheme?.id;
  if (!itss) return;
  const mapRes = await asApp().requestJira(route`/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${itss}`);
  const schemeIds = [
    ...new Set(
      ((await jsonOrThrow(mapRes, "get screen scheme mappings")) as { values?: Array<{ screenSchemeId: string }> }).values?.map(
        (m) => m.screenSchemeId,
      ),
    ),
  ];
  const screenIds = new Set<number>();
  for (const sid of schemeIds) {
    const res = await asApp().requestJira(route`/rest/api/3/screenscheme?id=${sid}`);
    const vals = ((await jsonOrThrow(res, "get screen scheme")) as {
      values?: Array<{ screens?: Record<string, number | undefined> }>;
    }).values;
    for (const v of vals ?? []) for (const n of Object.values(v.screens ?? {})) if (n) screenIds.add(n);
  }
  for (const screenId of screenIds) {
    const tabsRes = await asApp().requestJira(route`/rest/api/3/screens/${screenId}/tabs`);
    const tabs = (await jsonOrThrow(tabsRes, "get screen tabs")) as Array<{ id: number }>;
    let present = false;
    for (const tab of tabs) {
      const fRes = await asApp().requestJira(route`/rest/api/3/screens/${screenId}/tabs/${tab.id}/fields`);
      const fields = (await jsonOrThrow(fRes, "get tab fields")) as Array<{ id: string }>;
      if (fields.some((f) => f.id === fieldId)) present = true;
    }
    if (present || !tabs.length) continue;
    const add = await asApp().requestJira(route`/rest/api/3/screens/${screenId}/tabs/${tabs[0].id}/fields`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ fieldId }),
    });
    await jsonOrThrow(add, "add field to screen");
  }
}

export async function getServiceDeskId(projectKey: string): Promise<string | null> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/servicedesk`);
  const data = (await jsonOrThrow(res, "list service desks")) as { values?: Array<{ id: string; projectKey: string }> };
  return data.values?.find((d) => d.projectKey === projectKey)?.id ?? null;
}

export async function requestTypeMap(serviceDeskId: string): Promise<Map<string, string>> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`);
  const data = (await jsonOrThrow(res, "list request types")) as { values?: Array<{ id: string; name: string }> };
  return new Map((data.values ?? []).map((r) => [r.name, r.id]));
}

export async function listRequestTypeNames(serviceDeskId: string): Promise<string[]> {
  return [...(await requestTypeMap(serviceDeskId)).keys()];
}

export async function createRequestType(serviceDeskId: string, name: string): Promise<void> {
  const tRes = await asApp().requestJira(route`/rest/api/3/project/${(await projectKeyFor(serviceDeskId)) ?? ""}`);
  const types = ((await jsonOrThrow(tRes, "get project")) as { issueTypes?: Array<{ id: string; name: string; subtask: boolean }> }).issueTypes ?? [];
  const usable = types.filter((t) => !t.subtask);
  const issueTypeId = (usable.find((t) => /service request/i.test(t.name) && !/approval/i.test(t.name)) ?? usable[0])?.id;
  // Live-verified: groupIds makes the API reject the payload; the endpoint needs the experimental opt-in header.
  const res = await asApp().requestJira(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`, {
    method: "POST",
    headers: { ...JSON_HEADERS, "X-ExperimentalApi": "opt-in" },
    body: JSON.stringify({ name, description: name, issueTypeId }),
  });
  await jsonOrThrow(res, "create request type");
}

async function projectKeyFor(serviceDeskId: string): Promise<string | null> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}`);
  return ((await jsonOrThrow(res, "get service desk")) as { projectKey?: string }).projectKey ?? null;
}

export async function findSeedIssue(projectKey: string, summary: string): Promise<string | null> {
  const escaped = summary.replace(/["\\]/g, "\\$&");
  const res = await asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      jql: `project = "${projectKey}" AND summary ~ "\\"${escaped}\\""`,
      maxResults: 5,
      fields: ["summary"],
    }),
  });
  const data = (await jsonOrThrow(res, "find seed issue")) as { issues?: Array<{ key: string; fields?: { summary?: string } }> };
  return data.issues?.find((i) => i.fields?.summary === summary)?.key ?? null;
}

export async function createSeedRequest(
  serviceDeskId: string,
  requestType: string,
  summary: string,
  description: string,
  rtIds?: Map<string, string>,
): Promise<string> {
  const rtId = (rtIds ?? (await requestTypeMap(serviceDeskId))).get(requestType);
  if (rtId) {
    const res = await asApp().requestJira(route`/rest/servicedeskapi/request`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        serviceDeskId,
        requestTypeId: rtId,
        requestFieldValues: { summary, description },
      }),
    });
    return ((await jsonOrThrow(res, "create request")) as { issueKey: string }).issueKey;
  }
  // Fallback when request types could not be created: plain issue on the first non-subtask issue type.
  const projectKey = await projectKeyFor(serviceDeskId);
  const pRes = await asApp().requestJira(route`/rest/api/3/project/${projectKey ?? ""}`);
  const issueTypeId = ((await jsonOrThrow(pRes, "get project")) as { issueTypes?: Array<{ id: string; subtask: boolean }> }).issueTypes?.find(
    (t) => !t.subtask,
  )?.id;
  const res = await asApp().requestJira(route`/rest/api/3/issue`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      fields: { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary, description: paragraphAdf(description) },
    }),
  });
  return ((await jsonOrThrow(res, "create issue")) as { key: string }).key;
}

export async function addSeedLabel(issueKey: string): Promise<void> {
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ update: { labels: [{ add: SEED_LABEL }] } }),
  });
  if (!res.ok) await jsonOrThrow(res, "add seed label");
}

export async function resolveSeedIssue(issueKey: string): Promise<boolean> {
  const tRes = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);
  const { transitions } = (await jsonOrThrow(tRes, "get transitions")) as {
    transitions?: RawTransition[];
  };
  const done = pickResolveTransition(transitions);
  if (!done) return false;
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ transition: { id: done.id } }),
  });
  if (!res.ok) await jsonOrThrow(res, "transition issue");
  return true;
}

export async function addPublicComment(issueKey: string, body: string): Promise<void> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}/comment`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ body, public: true }),
  });
  await jsonOrThrow(res, "add public comment");
}

export async function getSeedIssueState(
  issueKey: string,
  fieldId: string,
): Promise<{ labels: string[]; team: Team | null; statusCategory: string | null }> {
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=labels,status,${fieldId}`);
  const f = ((await jsonOrThrow(res, "get seed issue")) as { fields: Record<string, any> }).fields;
  return {
    labels: (f.labels as string[] | undefined) ?? [],
    team: teamOf(f[fieldId]),
    statusCategory: f.status?.statusCategory?.key ?? null,
  };
}

export async function listSeedCommentBodies(issueKey: string): Promise<string[]> {
  return (await getComments(issueKey)).map((c) => c.text);
}

// ---- Confluence (Bounce Desk exception brief) ----

export async function findSpaceId(spaceKey: string): Promise<string | null> {
  const res = await asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { results?: Array<{ id: string }> };
  return data.results?.[0]?.id ?? null;
}

export async function createConfluencePage(spaceId: string, title: string, storageXhtml: string): Promise<string> {
  const res = await asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ spaceId, status: "current", title, body: { representation: "storage", value: storageXhtml } }),
  });
  const page = (await jsonOrThrow(res, "create confluence page")) as { _links?: { base?: string; webui?: string }; id?: string };
  return `${page._links?.base ?? ""}${page._links?.webui ?? ""}` || String(page.id ?? "");
}
