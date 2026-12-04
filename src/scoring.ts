import type { SignalResult } from "./twg/client";

export type GateStatus = "RED" | "AMBER" | "GREEN";
export type SignalSeverity = "block" | "warn" | "pass" | "unavailable";

export interface Citation {
  id: string;
  title: string;
  url: string;
  source: "JSM Incident" | "Confluence ADR" | "Bitbucket PR";
  detail: string;
}

export interface EvaluatedSignal {
  key: "incidents" | "adrDrift" | "repoMismatch";
  label: string;
  severity: SignalSeverity;
  summary: string;
  citations: Citation[];
}

export interface GateEvaluation {
  status: GateStatus;
  headline: string;
  signals: EvaluatedSignal[];
  blockerMarkdown: string;
}

export interface RawSignals {
  incidents: SignalResult<Array<{ key: string; summary: string; priority: string; url: string }>>;
  adrDrift: SignalResult<
    Array<{
      id: string;
      title: string;
      updatedAt: string;
      url: string;
      modifiedAfterWorkStarted: boolean;
    }>
  >;
  repoMismatch: SignalResult<{
    jiraStatus: string;
    openPrs: Array<{ id: string; title: string; url: string }>;
    mergedPrCount: number;
  }>;
}

export function evaluateShipGate(raw: RawSignals): GateEvaluation {
  const signals: EvaluatedSignal[] = [];

  // 1. Active Incident Risk (RED if any High/Critical open incident)
  if (raw.incidents.status === "unavailable") {
    signals.push({
      key: "incidents",
      label: "Active Incident Risk",
      severity: "unavailable",
      summary: "Source unavailable (Teamwork Graph preview timeout).",
      citations: [],
    });
  } else {
    const active = raw.incidents.data;
    const critical = active.filter((i) => /highest|high|critical|p1|p2/i.test(i.priority));

    if (critical.length > 0) {
      signals.push({
        key: "incidents",
        label: "Active Incident Risk",
        severity: "block",
        summary: `${critical.length} high-priority incident(s) linked to this component.`,
        citations: critical.map((i) => ({
          id: i.key,
          title: `${i.key}: ${i.summary}`,
          url: i.url,
          source: "JSM Incident",
          detail: `Priority: ${i.priority}`,
        })),
      });
    } else if (active.length > 0) {
      signals.push({
        key: "incidents",
        label: "Active Incident Risk",
        severity: "warn",
        summary: `${active.length} non-critical incident(s) currently open.`,
        citations: active.map((i) => ({
          id: i.key,
          title: `${i.key}: ${i.summary}`,
          url: i.url,
          source: "JSM Incident",
          detail: `Priority: ${i.priority}`,
        })),
      });
    } else {
      signals.push({
        key: "incidents",
        label: "Active Incident Risk",
        severity: "pass",
        summary: "No active incidents linked to this service.",
        citations: [],
      });
    }
  }

  // 2. Confluence Decision Drift (AMBER if an ADR changed after work started)
  if (raw.adrDrift.status === "unavailable") {
    signals.push({
      key: "adrDrift",
      label: "Decision Drift (ADRs)",
      severity: "unavailable",
      summary: "Source unavailable (Confluence graph node unreachable).",
      citations: [],
    });
  } else {
    const drifted = raw.adrDrift.data.filter((p) => p.modifiedAfterWorkStarted);
    if (drifted.length > 0) {
      signals.push({
        key: "adrDrift",
        label: "Decision Drift (ADRs)",
        severity: "warn",
        summary: `${drifted.length} linked ADR(s) modified since work began.`,
        citations: drifted.map((p) => ({
          id: p.id,
          title: p.title,
          url: p.url,
          source: "Confluence ADR",
          detail: `Updated ${p.updatedAt}`,
        })),
      });
    } else {
      signals.push({
        key: "adrDrift",
        label: "Decision Drift (ADRs)",
        severity: "pass",
        summary: "Linked architecture decisions are up to date.",
        citations: [],
      });
    }
  }

  // 3. Board-vs-Repo Mismatch (RED if ticket is Done/Ready with open PRs; AMBER if PR merged but still In Progress)
  if (raw.repoMismatch.status === "unavailable") {
    signals.push({
      key: "repoMismatch",
      label: "Board-vs-Repo Sync",
      severity: "unavailable",
      summary: "Source unavailable (Dev artifact lookup failed).",
      citations: [],
    });
  } else {
    const { jiraStatus, openPrs, mergedPrCount } = raw.repoMismatch.data;
    const isMarkedDone = /done|ready for release|closed/i.test(jiraStatus);

    if (isMarkedDone && openPrs.length > 0) {
      signals.push({
        key: "repoMismatch",
        label: "Board-vs-Repo Sync",
        severity: "block",
        summary: `Ticket is "${jiraStatus}" but ${openPrs.length} PR(s) are still unmerged.`,
        citations: openPrs.map((pr) => ({
          id: pr.id,
          title: pr.title,
          url: pr.url,
          source: "Bitbucket PR",
          detail: "Open PR",
        })),
      });
    } else if (!isMarkedDone && mergedPrCount > 0 && openPrs.length === 0) {
      signals.push({
        key: "repoMismatch",
        label: "Board-vs-Repo Sync",
        severity: "warn",
        summary: `Code merged (${mergedPrCount} PR), but Jira status is still "${jiraStatus}".`,
        citations: [],
      });
    } else {
      signals.push({
        key: "repoMismatch",
        label: "Board-vs-Repo Sync",
        severity: "pass",
        summary: "Jira status aligns with repository state.",
        citations: [],
      });
    }
  }

  // Aggregate overall gate status. Unavailable is neither block nor warn, so remaining
  // passing signals can still yield GREEN.
  const hasBlock = signals.some((s) => s.severity === "block");
  const hasWarn = signals.some((s) => s.severity === "warn");

  const status: GateStatus = hasBlock ? "RED" : hasWarn ? "AMBER" : "GREEN";
  const headline =
    status === "RED"
      ? "Do Not Ship — Critical blockers detected"
      : status === "AMBER"
        ? "Ship with Caution — Context needs review"
        : "Safe to Ship — All context checks passed";

  const allCitations = signals.flatMap((s) => s.citations);
  const blockerMarkdown =
    allCitations.length > 0
      ? allCitations.map((c) => `- **${c.source}:** [${c.title}](${c.url}) (${c.detail})`).join("\n")
      : "- Flagged manually via Conviction Ship Gate.";

  return { status, headline, signals, blockerMarkdown };
}
