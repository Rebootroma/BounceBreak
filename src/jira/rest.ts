import api, { route } from "@forge/api";
import type { Citation, IssueSnapshot } from "../types";

type JiraIssuePayload = {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    status?: { name?: string; statusCategory?: { key?: string; name?: string } };
    issuetype?: { name?: string };
    project?: { id?: string; key?: string };
    priority?: { name?: string };
    updated?: string;
    created?: string;
  };
  self?: string;
};

export type IncidentRecord = {
  key: string;
  summary: string;
  priority: string;
  url: string;
};

type SearchPayload = {
  issues?: JiraIssuePayload[];
};

type RemoteLinkPayload = {
  object?: { url?: string; title?: string };
};

type ConfluencePagePayload = {
  id: string;
  title?: string;
  status?: string;
  _links?: { webui?: string; base?: string };
  version?: { when?: string };
  body?: { storage?: { value?: string } };
};

type ForgeResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

const jsonOrThrow = async (res: ForgeResponse, label: string): Promise<unknown> => {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${label} failed (${res.status}): ${text.slice(0, 180)}`);
  }
  return res.json();
};

export const issueAri = (cloudId: string, issueId: string) =>
  `ari:cloud:jira:${cloudId}:issue/${issueId}`;

export const projectAri = (cloudId: string, projectId: string) =>
  `ari:cloud:jira:${cloudId}:project/${projectId}`;

const siteOriginFromSelf = (selfUrl?: string): string | undefined => {
  if (!selfUrl) return undefined;
  try {
    return new URL(selfUrl).origin;
  } catch {
    return undefined;
  }
};

export async function fetchIssueSnapshot(
  issueKeyOrId: string,
  fallback?: { projectKey?: string; projectId?: string; issueId?: string }
): Promise<IssueSnapshot> {
  const res = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${issueKeyOrId}?fields=summary,status,issuetype,project,updated,created`
    );
  const issue = (await jsonOrThrow(res, "Jira issue")) as JiraIssuePayload;
  const origin = siteOriginFromSelf(issue.self);
  return {
    key: issue.key,
    id: issue.id || fallback?.issueId || "",
    summary: issue.fields?.summary || issue.key,
    status: issue.fields?.status?.name || "Unknown",
    statusCategory: issue.fields?.status?.statusCategory?.key || "unknown",
    issueType: issue.fields?.issuetype?.name || "Unknown",
    projectKey: issue.fields?.project?.key || fallback?.projectKey || "",
    projectId: issue.fields?.project?.id || fallback?.projectId || "",
    webUrl: origin ? `${origin}/browse/${issue.key}` : undefined,
    updated: issue.fields?.updated,
    created: issue.fields?.created,
  };
}

const toIncidentRecords = (issues: JiraIssuePayload[] | undefined): IncidentRecord[] =>
  (issues || []).map((issue) => {
    const origin = siteOriginFromSelf(issue.self);
    return {
      key: issue.key,
      summary: issue.fields?.summary || issue.key,
      priority: issue.fields?.priority?.name || "",
      url: origin ? `${origin}/browse/${issue.key}` : "",
    };
  });

export async function searchOpenIncidents(projectKey: string): Promise<IncidentRecord[]> {
  if (!projectKey) return [];
  const jql = `project = "${projectKey}" AND issuetype in ("Incident","Major Incident") AND resolution IS EMPTY`;
  const fields = ["summary", "status", "issuetype", "priority"];
  const enhanced = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ jql, maxResults: 20, fields }),
  });
  if (enhanced.ok) {
    const body = (await enhanced.json()) as SearchPayload;
    return toIncidentRecords(body.issues);
  }
  const legacy = await api
    .asUser()
    .requestJira(route`/rest/api/3/search?jql=${jql}&maxResults=20&fields=summary,status,issuetype,priority`);
  const body = (await jsonOrThrow(legacy, "Incident search")) as SearchPayload;
  return toIncidentRecords(body.issues);
}

const CONFLUENCE_PAGE_RE =
  /\/wiki\/spaces\/[^/]+\/pages\/(\d+)/i;
const CONFLUENCE_VIEWID_RE = /[?&]pageId=(\d+)/i;

export function parseConfluencePageId(url: string): string | undefined {
  const match = url.match(CONFLUENCE_PAGE_RE) || url.match(CONFLUENCE_VIEWID_RE);
  return match?.[1];
}

export async function fetchRemoteConfluencePages(issueKey: string): Promise<
  Array<{ pageId: string; title: string; url: string; when?: string; body?: string }>
> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  const links = (await jsonOrThrow(res, "Remote links")) as RemoteLinkPayload[];
  const pages: Array<{ pageId: string; title: string; url: string; when?: string; body?: string }> =
    [];

  for (const link of links || []) {
    const url = link.object?.url;
    if (!url) continue;
    const pageId = parseConfluencePageId(url);
    if (!pageId) continue;
    try {
      const pageRes = await api
        .asUser()
        .requestConfluence(
          route`/wiki/rest/api/content/${pageId}?expand=version,body.storage,_links`
        );
      const page = (await jsonOrThrow(pageRes, "Confluence page")) as ConfluencePagePayload;
      const webPath = page._links?.webui || "";
      const base = page._links?.base || "";
      pages.push({
        pageId,
        title: page.title || link.object?.title || `Page ${pageId}`,
        url: webPath.startsWith("http") ? webPath : `${base}${webPath}` || url,
        when: page.version?.when,
        body: page.body?.storage?.value,
      });
    } catch {
      pages.push({
        pageId,
        title: link.object?.title || `Page ${pageId}`,
        url,
      });
    }
  }

  return pages;
}

export async function addIssueLabel(issueKey: string, label: string): Promise<boolean> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ update: { labels: [{ add: label }] } }),
  });
  return res.ok;
}

export function toAdfParagraph(text: string) {
  return {
    type: "paragraph",
    content: [{ type: "text", text }],
  };
}

export async function postIssueComment(
  issueKey: string,
  summary: string,
  citations: Citation[]
): Promise<{ id: string }> {
  const citationLines =
    citations.length === 0
      ? [toAdfParagraph("No citations provided.")]
      : citations.map((citation) => {
          const line = citation.url
            ? `${citation.label} — ${citation.url}`
            : citation.key
              ? `${citation.label} (${citation.key})`
              : citation.label;
          return toAdfParagraph(line);
        });

  const body = {
    type: "doc",
    version: 1,
    content: [
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Conviction — Ship Gate blocker" }],
      },
      toAdfParagraph(`Issue: ${issueKey}`),
      toAdfParagraph(summary),
      {
        type: "heading",
        attrs: { level: 4 },
        content: [{ type: "text", text: "Citations" }],
      },
      ...citationLines,
    ],
  };

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
  const json = (await jsonOrThrow(res, "Add comment")) as { id?: string };
  if (!json.id) {
    throw new Error("Comment posted but Jira did not return an id");
  }
  return { id: json.id };
}

export function parseCitations(raw: Citation[] | string): Citation[] {
  if (Array.isArray(raw)) {
    return raw.filter((item) => item && item.label);
  }
  return String(raw || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ kind: "issue" as const, label: line, url: line.startsWith("http") ? line : undefined }));
}
