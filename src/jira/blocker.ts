import type { RaiseBlockerInput, RaiseBlockerResult } from "../types";
import { addIssueLabel, parseCitations, postIssueComment } from "./rest";

const SHIP_BLOCKED_LABEL = "ship-blocked";

export async function raiseBlocker(input: RaiseBlockerInput): Promise<RaiseBlockerResult> {
  const issueKey = String(input.issueKey || "").trim();
  const summary = String(input.summary || "").trim();
  if (!issueKey) {
    return { ok: false, error: "issueKey is required" };
  }
  if (!summary) {
    return { ok: false, error: "summary is required" };
  }

  try {
    const citations = parseCitations(input.citations);
    const comment = await postIssueComment(issueKey, summary, citations);
    let labelAdded = false;
    try {
      labelAdded = await addIssueLabel(issueKey, SHIP_BLOCKED_LABEL);
    } catch {
      labelAdded = false;
    }
    return { ok: true, commentId: comment.id, labelAdded };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message || err).slice(0, 240) };
  }
}
