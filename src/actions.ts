import { raiseBlocker } from "./jira/blocker";

type ActionPayload = {
  issueKey?: string;
  summary?: string;
  citations?: string;
  context?: {
    jira?: { issueKey?: string };
  };
};

export async function raiseBlockerHandler(payload: ActionPayload) {
  const issueKey = String(payload?.issueKey || payload?.context?.jira?.issueKey || "").trim();
  const result = await raiseBlocker({
    issueKey,
    summary: String(payload?.summary || "").trim(),
    citations: payload?.citations || "",
  });
  if (!result.ok) {
    return `Could not raise ship-gate blocker: ${result.error || "unknown error"}`;
  }
  const label = result.labelAdded ? " Label `ship-blocked` was added." : " Comment posted; label could not be added.";
  return `Ship-gate blocker posted on ${issueKey} (comment ${result.commentId}).${label}`;
}
