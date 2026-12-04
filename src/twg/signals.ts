import type { IssueSnapshot } from "../types";
import type { RawSignals } from "../scoring";
import { fetchSignalSafely, requestTwg } from "./client";
import { LINKED_PULL_REQUESTS, SPACE_WORK_ITEMS } from "./queries";
import { fetchRemoteConfluencePages, issueAri, projectAri, searchOpenIncidents } from "../jira/rest";

type WorkItemNode = {
  id?: string;
  key?: string;
  summary?: string;
  webUrl?: string;
  issueType?: { name?: string };
  status?: { name?: string; statusCategory?: { key?: string; name?: string } };
};

type PullRequestNode = {
  id?: string;
  title?: string;
  displayName?: string;
  displayId?: string;
  url?: string;
  status?: string;
};

type Connection<T> = {
  edges?: Array<{ node?: T | null }>;
};

type IncidentRow = {
  key: string;
  summary: string;
  priority: string;
  url: string;
};

const CONNECTION_NODES = <T,>(connection?: Connection<T>): T[] =>
  (connection?.edges || []).map((edge) => edge.node).filter((node): node is T => Boolean(node));

const INCIDENT_TYPE = /incident/i;
const DONE = /^(done|complete)$/i;
const OPEN_PR = /^(OPEN|DRAFT)$/i;
const MERGED_PR = /^MERGED$/i;

export async function fetchIncidentSignal(
  issue: IssueSnapshot,
  cloudId: string
): Promise<RawSignals["incidents"]> {
  return fetchSignalSafely(async () => {
    const byKey = new Map<string, IncidentRow>();
    let twgFailed = false;
    let restFailed = false;

    if (cloudId && issue.projectId) {
      const twg = await requestTwg<{ jiraSpaceWorkItems?: Connection<WorkItemNode> }>(
        "cvn_spaceItems",
        SPACE_WORK_ITEMS,
        { spaceAri: projectAri(cloudId, issue.projectId) }
      );
      if (twg.ok) {
        for (const node of CONNECTION_NODES(twg.data.jiraSpaceWorkItems)) {
          const typeName = node.issueType?.name || "";
          const category = node.status?.statusCategory?.key || "";
          if (!node.key || !INCIDENT_TYPE.test(typeName) || DONE.test(category)) continue;
          byKey.set(node.key, {
            key: node.key,
            summary: node.summary || node.key,
            priority: "",
            url: node.webUrl || "",
          });
        }
      } else {
        twgFailed = true;
      }
    }

    try {
      const rest = await searchOpenIncidents(issue.projectKey);
      for (const row of rest) {
        byKey.set(row.key, row);
      }
    } catch {
      restFailed = true;
    }

    if (twgFailed && restFailed && byKey.size === 0) {
      throw new Error("Could not read incident risk");
    }

    return [...byKey.values()];
  }, "Could not read incident risk");
}

export async function fetchDecisionSignal(
  issue: IssueSnapshot
): Promise<RawSignals["adrDrift"]> {
  return fetchSignalSafely(async () => {
    const pages = await fetchRemoteConfluencePages(issue.key);
    const workStarted = issue.created || issue.updated || "";
    return pages.map((page) => ({
      id: page.pageId,
      title: page.title,
      updatedAt: page.when || "",
      url: page.url,
      modifiedAfterWorkStarted: Boolean(workStarted && page.when && page.when > workStarted),
    }));
  }, "Could not read Confluence decision pages");
}

export async function fetchRepoSignal(
  issue: IssueSnapshot,
  cloudId: string
): Promise<RawSignals["repoMismatch"]> {
  return fetchSignalSafely(async () => {
    if (!cloudId || !issue.id) {
      throw new Error("Missing cloudId or issue id for Teamwork Graph pull-request query");
    }
    const twg = await requestTwg<{
      jiraWorkItemLinkedExternalPullRequests?: Connection<PullRequestNode>;
    }>("cvn_linkedPrs", LINKED_PULL_REQUESTS, { id: issueAri(cloudId, issue.id) });

    if (!twg.ok) {
      throw new Error(twg.error);
    }

    const prs = CONNECTION_NODES(twg.data.jiraWorkItemLinkedExternalPullRequests);
    const openPrs = prs
      .filter((pr) => OPEN_PR.test(pr.status || ""))
      .map((pr) => ({
        id: String(pr.displayId || pr.id || pr.url || "pr"),
        title: pr.title || pr.displayName || String(pr.displayId || pr.id || "Pull request"),
        url: pr.url || "",
      }));
    const mergedPrCount = prs.filter((pr) => MERGED_PR.test(pr.status || "")).length;

    return {
      jiraStatus: issue.status,
      openPrs,
      mergedPrCount,
    };
  }, "Could not read linked pull requests");
}

export async function fetchRawSignals(issue: IssueSnapshot, cloudId: string): Promise<RawSignals> {
  const [incidents, adrDrift, repoMismatch] = await Promise.all([
    fetchIncidentSignal(issue, cloudId),
    fetchDecisionSignal(issue),
    fetchRepoSignal(issue, cloudId),
  ]);
  return { incidents, adrDrift, repoMismatch };
}
