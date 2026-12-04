import Resolver from "@forge/resolver";
import { fetchIssueSnapshot } from "../jira/rest";
import { raiseBlocker } from "../jira/blocker";
import { evaluateShipGate } from "../scoring";
import { fetchRawSignals } from "../twg/signals";
import type { Citation } from "../types";

const resolver = new Resolver();

type ResolverRequest = {
  payload?: {
    issueKey?: string;
    summary?: string;
    citations?: Citation[] | string;
    blockerMarkdown?: string;
  };
  context?: {
    cloudId?: string;
    extension?: {
      issue?: { key?: string; id?: string };
      project?: { key?: string; id?: string };
    };
  };
};

const issueFromContext = (req: ResolverRequest) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error("No issue key in panel context");
  }
  return {
    issueKey,
    issueId: req.context?.extension?.issue?.id,
    projectKey: req.context?.extension?.project?.key,
    projectId: req.context?.extension?.project?.id,
    cloudId: req.context?.cloudId || "",
  };
};

resolver.define("getGateEvaluation", async (req: ResolverRequest) => {
  const ctx = issueFromContext(req);
  const issue = await fetchIssueSnapshot(ctx.issueKey, {
    issueId: ctx.issueId,
    projectKey: ctx.projectKey,
    projectId: ctx.projectId,
  });
  const raw = await fetchRawSignals(issue, ctx.cloudId);
  return evaluateShipGate(raw);
});

resolver.define("raiseBlocker", async (req: ResolverRequest) => {
  const ctx = issueFromContext(req);
  return raiseBlocker({
    issueKey: ctx.issueKey,
    summary: req.payload?.summary || "",
    citations: req.payload?.citations || req.payload?.blockerMarkdown || [],
  });
});

export const panelHandler = resolver.getDefinitions();
