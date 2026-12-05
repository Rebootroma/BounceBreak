import api, { route } from "@forge/api";
import { jsonOrThrow } from "./rest";
import { grantedIssueIds, hasProjectAdmin, hasProjectPermissions } from "../seed/admin";
import { pickProgressTransition, pickResolveTransition, seedableRequestType, type RawTransition } from "../seed/run";
import { jqlField, mapHistoryIssues, requestTypeName, teamOf, type RawIssue } from "./history";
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

export type JiraCall = (r: ReturnType<typeof route>, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;
const appCall: JiraCall = (r, init) => asApp().requestJira(r, init);

/** Retries once on 429 or 5xx after a short pause, so one busy moment does not empty an answer. */
export function withRetry(call: JiraCall, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): JiraCall {
  return async (r, init) => {
    const first = await call(r, init);
    if (first.status !== 429 && first.status < 500) return first;
    await wait(500);
    return call(r, init);
  };
}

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
  const rtId = await findRequestTypeFieldId();
  const fields = ["issuetype", "project", "resolutiondate", "status", "description", "created", ...(fi ? [fi.id] : []), ...(rtId ? [rtId] : [])];
  const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields.join(",")}`);
  const issue = (await jsonOrThrow(res, "get issue")) as { fields: Record<string, any> };
  const f = issue.fields;

  let requestType: string | null = rtId ? requestTypeName(f[rtId]) : null;
  if (!requestType) {
    const sd = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}?expand=requestType`);
    if (sd.ok) requestType = requestTypeName(await sd.json());
  }

  return {
    requestType,
    issueType: f.issuetype?.name ?? "",
    projectKey: f.project?.key ?? issueKey.split("-")[0],
    resolved: Boolean(f.resolutiondate) || f.status?.statusCategory?.key === "done",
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
  const match = fields.find((f) => f.schema?.custom?.endsWith("sd-customer-request") || f.schema?.custom?.endsWith(":vp-origin"));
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
      jql: `project = "${projectKey}" AND statusCategory = Done AND ${jqlField(fieldId)} IS NOT EMPTY ORDER BY statuscategorychangedate DESC`,
      maxResults: 50,
      fields: ["issuetype", "resolutiondate", "statuscategorychangedate", fieldId, ...(rtId ? [rtId] : [])],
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

export type Comment = { id: string; created: string; public: boolean; authorAccountId: string; text: string };

type PlatformComment = { id: string | number; created?: string; author?: { accountId?: string }; body?: unknown; jsdPublic?: boolean };
type ServiceDeskComment = { id: string | number; created?: { iso8601?: string }; public?: boolean; author?: { accountId?: string }; body?: string };

/** Maps a platform (/rest/api/3) comment. Public only when jsdPublic is exactly true: a missing flag counts as internal. */
export const mapPlatformComment = (c: PlatformComment): Comment => ({
  id: String(c.id),
  created: c.created ?? "",
  public: c.jsdPublic === true,
  authorAccountId: c.author?.accountId ?? "",
  text: typeof c.body === "string" ? c.body : adfText(c.body),
});

/** Maps a servicedesk API comment. Public only when public is exactly true. */
export const mapServiceDeskComment = (c: ServiceDeskComment): Comment => ({
  id: String(c.id),
  created: c.created?.iso8601 ?? "",
  public: c.public === true,
  authorAccountId: c.author?.accountId ?? "",
  text: c.body ?? "",
});

export async function getComments(issueKey: string): Promise<Comment[]> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}/comment?limit=100`);
  if (res.status === 404) {
    // No request type (e.g. seeded while request types were missing): the servicedesk endpoint 404s, the platform one works.
    const pr = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100`);
    const pd = (await jsonOrThrow(pr, "get comments")) as { comments?: PlatformComment[] };
    return (pd.comments ?? []).map(mapPlatformComment);
  }
  const data = (await jsonOrThrow(res, "get comments")) as { values?: ServiceDeskComment[] };
  return (data.values ?? []).map(mapServiceDeskComment);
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
  return hasProjectAdmin(await jsonOrThrow(res, "check permissions"), projectId);
}

/**
 * Checks (asApp) whether accountId holds every permission on the issue itself, so issue security levels count.
 * Fails closed: empty accountId, an empty permission list, a missing issue ID or any API error returns false.
 */
export async function hasIssuePermissions(
  issueKey: string,
  accountId: string,
  permissions: readonly string[],
  call: JiraCall = appCall,
): Promise<boolean> {
  if (!accountId || !permissions.length) return false;
  try {
    const iRes = await call(route`/rest/api/3/issue/${issueKey}?fields=project`);
    const issueId = Number(((await jsonOrThrow(iRes, "get issue id")) as { id?: string } | null)?.id);
    if (!Number.isFinite(issueId) || issueId <= 0) return false;
    const res = await call(route`/rest/api/3/permissions/check`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ accountId, projectPermissions: [{ permissions: [...permissions], issues: [issueId] }] }),
    });
    return grantedIssueIds(await jsonOrThrow(res, "check permissions"), permissions).has(issueId);
  } catch {
    return false;
  }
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

/** Seedable request types, plus how many could not be checked (non-OK or thrown field lookup, e.g. 429/5xx). Unseedable types are not failures. */
export async function listRequestTypes(
  serviceDeskId: string,
  call: JiraCall = appCall,
): Promise<{ types: Array<{ id: string; name: string }>; lookupFailures: number }> {
  const res = await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`);
  const data = (await jsonOrThrow(res, "list request types")) as { values?: Array<{ id: string; name: string }> };
  const all = (data.values ?? []).map((r) => ({ id: String(r.id), name: r.name }));
  // Only types with summary and description fields and no other required field.
  const checked = await Promise.all(
    all.map(async (rt): Promise<{ rt: { id: string; name: string } | null; failed: boolean }> => {
      try {
        const fr = await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${rt.id}/field`);
        if (!fr.ok) return { rt: null, failed: true };
        const fd = (await fr.json()) as { requestTypeFields?: Array<{ fieldId: string; required?: boolean }> };
        const fields = (fd.requestTypeFields ?? []).map((f) => ({ fieldId: f.fieldId, required: Boolean(f.required) }));
        return { rt: seedableRequestType(fields) ? rt : null, failed: false };
      } catch {
        return { rt: null, failed: true };
      }
    }),
  );
  return {
    types: checked.flatMap((c) => (c.rt ? [c.rt] : [])),
    lookupFailures: checked.filter((c) => c.failed).length,
  };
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

/** Raises the request on behalf of `raiseOnBehalfOf` so the reporter is a real user; retries once without it on a 4xx (the user may not be allowed as a raiser). */
export async function createSeedRequest(
  serviceDeskId: string,
  requestTypeId: string,
  summary: string,
  description: string,
  raiseOnBehalfOf?: string,
  call: JiraCall = appCall,
): Promise<string> {
  const send = (onBehalf?: string) =>
    call(route`/rest/servicedeskapi/request`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        serviceDeskId,
        requestTypeId,
        requestFieldValues: { summary, description },
        ...(onBehalf ? { raiseOnBehalfOf: onBehalf } : {}),
      }),
    });
  let res = await send(raiseOnBehalfOf);
  if (!res.ok && raiseOnBehalfOf && res.status >= 400 && res.status < 500) res = await send();
  return ((await jsonOrThrow(res, "create request")) as { issueKey: string }).issueKey;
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
  const post = async (id: string, label: string) => {
    const res = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ transition: { id } }),
    });
    if (!res.ok) await jsonOrThrow(res, label);
  };
  // Two steps at most: some workflows need one non-done step (e.g. In progress) before a done transition exists.
  for (let step = 0; step < 2; step++) {
    const tRes = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);
    const { transitions } = (await jsonOrThrow(tRes, "get transitions")) as { transitions?: RawTransition[] };
    const done = pickResolveTransition(transitions);
    if (done) {
      await post(done.id, "transition issue");
      return true;
    }
    const first = step === 0 ? pickProgressTransition(transitions) : undefined;
    if (!first) return false;
    await post(first.id, "transition issue (first step)");
  }
  return false;
}

export async function addPublicComment(issueKey: string, body: string): Promise<void> {
  const res = await asApp().requestJira(route`/rest/servicedeskapi/request/${issueKey}/comment`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ body, public: true }),
  });
  if (res.status === 404) {
    // No request type on the issue (sd.customerview.error.vpOriginMissing): the platform endpoint without the internal property is public.
    const pr = await asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: paragraphAdf(body) }),
    });
    await jsonOrThrow(pr, "add public comment");
    return;
  }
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

/**
 * Returns the subset of projectKeys whose project the user can browse (BROWSE_PROJECTS), checked asApp.
 * Fails closed: empty accountId gives an empty set, and a key that does not resolve is left out.
 * API errors propagate so the caller can decide (the actions treat them as nothing browsable).
 */
export async function browsableProjectKeys(accountId: string, projectKeys: string[], call: JiraCall = withRetry(appCall)): Promise<Set<string>> {
  const out = new Set<string>();
  if (!accountId || !projectKeys.length) return out;
  // A project that cannot be looked up (missing, hidden, or Jira still busy after a retry) is skipped on its own,
  // so one failure never empties the answer for every other project.
  const resolved = (
    await Promise.all(
      projectKeys.map(async (key) => {
        try {
          const res = await call(route`/rest/api/3/project/${key}`);
          if (!res.ok) return null;
          const id = Number(((await res.json()) as { id?: string } | null)?.id);
          return Number.isFinite(id) ? { key, id } : null;
        } catch {
          return null;
        }
      }),
    )
  ).filter((p): p is { key: string; id: number } => p !== null);
  if (!resolved.length) return out;
  const res = await call(route`/rest/api/3/permissions/check`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      accountId,
      projectPermissions: [{ permissions: ["BROWSE_PROJECTS"], projects: resolved.map((p) => p.id) }],
    }),
  });
  const body = await jsonOrThrow(res, "check permissions");
  for (const p of resolved) if (hasProjectPermissions(body, p.id, ["BROWSE_PROJECTS"])) out.add(p.key);
  return out;
}

const ISSUE_BATCH = 100;

/**
 * Returns the subset of issueKeys the user can browse, checked per issue (asApp), so issue security levels count.
 * Works in batches of 100: one bulk fetch to resolve issue IDs, then one permission check per batch.
 * Bulk fetch (not JQL) resolves the IDs because strict JQL rejects the whole query when one key no longer
 * exists; bulk fetch leaves deleted issues out. A key that comes back under another key (moved issue) is left out.
 * Fails closed: empty accountId, or any API error, gives an empty set.
 */
export async function browsableIssueKeys(accountId: string, issueKeys: string[], call: JiraCall = withRetry(appCall)): Promise<Set<string>> {
  const out = new Set<string>();
  const keys = [...new Set(issueKeys.filter((k) => typeof k === "string" && k !== ""))];
  if (!accountId || !keys.length) return out;
  // Each batch fails closed on its own: an error hides that batch's issues, not every issue.
  for (let i = 0; i < keys.length; i += ISSUE_BATCH) {
    try {
      const batch = keys.slice(i, i + ISSUE_BATCH);
      const wanted = new Set(batch);
      const fRes = await call(route`/rest/api/3/issue/bulkfetch`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ issueIdsOrKeys: batch, fields: ["project"] }),
      });
      const found = ((await jsonOrThrow(fRes, "bulk fetch issues")) as { issues?: Array<{ id?: string; key?: string }> } | null)?.issues;
      const idToKey = new Map<number, string>();
      for (const issue of Array.isArray(found) ? found : []) {
        const id = Number(issue?.id);
        if (typeof issue?.key === "string" && wanted.has(issue.key) && Number.isFinite(id) && id > 0) idToKey.set(id, issue.key);
      }
      if (!idToKey.size) continue;
      const pRes = await call(route`/rest/api/3/permissions/check`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ accountId, projectPermissions: [{ permissions: ["BROWSE_PROJECTS"], issues: [...idToKey.keys()] }] }),
      });
      const granted = grantedIssueIds(await jsonOrThrow(pRes, "check permissions"), ["BROWSE_PROJECTS"]);
      for (const [id, key] of idToKey) if (granted.has(id)) out.add(key);
    } catch {
      continue;
    }
  }
  return out;
}
