export type CitationKind = "issue" | "page" | "pr" | "incident";

export type Citation = {
  kind: CitationKind;
  label: string;
  url?: string;
  key?: string;
};

export type IssueSnapshot = {
  key: string;
  id: string;
  summary: string;
  status: string;
  statusCategory: string;
  issueType: string;
  projectKey: string;
  projectId: string;
  webUrl?: string;
  updated?: string;
  created?: string;
};

export type RaiseBlockerInput = {
  issueKey: string;
  summary: string;
  citations: Citation[] | string;
};

export type RaiseBlockerResult = {
  ok: boolean;
  commentId?: string;
  labelAdded?: boolean;
  error?: string;
};
