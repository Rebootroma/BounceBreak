import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box,
  Button,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  SectionMessageAction,
  Spinner,
  Stack,
  Text,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const STATUS_APPEARANCE = {
  RED: "error",
  AMBER: "warning",
  GREEN: "success",
};

const SEVERITY_LOZENGE = {
  block: { text: "BLOCK", appearance: "removed" },
  warn: { text: "WARN", appearance: "moved" },
  pass: { text: "PASS", appearance: "success" },
  unavailable: { text: "UNAVAILABLE", appearance: "default" },
};

const App = () => {
  const [evaluation, setEvaluation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [blocking, setBlocking] = useState(false);
  const [blockerPosted, setBlockerPosted] = useState(false);
  const [error, setError] = useState(null);

  const loadGate = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await invoke("getGateEvaluation");
      setEvaluation(data);
    } catch (err) {
      setError(err?.message || "Failed to evaluate ship readiness.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGate();
  }, []);

  const handleRaiseBlocker = async () => {
    if (!evaluation) return;
    setBlocking(true);
    try {
      await invoke("raiseBlocker", {
        summary: evaluation.headline,
        citations: evaluation.blockerMarkdown,
      });
      setBlockerPosted(true);
    } catch (err) {
      setError(err?.message || "Could not post blocker comment.");
    } finally {
      setBlocking(false);
    }
  };

  if (loading) {
    return (
      <Box padding="space.200">
        <Inline alignBlock="center" space="space.100">
          <Spinner size="small" label="Evaluating ship gate" />
          <Text>Evaluating Teamwork Graph context...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Box padding="space.200">
        <SectionMessage
          appearance="error"
          title="Conviction Error"
          actions={[
            <SectionMessageAction onClick={loadGate}>Retry</SectionMessageAction>,
          ]}
        >
          <Text>{error}</Text>
        </SectionMessage>
      </Box>
    );
  }

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <SectionMessage
          appearance={STATUS_APPEARANCE[evaluation.status]}
          title={evaluation.headline}
        >
          <Text>
            Evaluated across active JSM incidents, linked Confluence ADRs, and repository state.
          </Text>
        </SectionMessage>

        <Stack space="space.150">
          {evaluation.signals.map((signal) => {
            const badge = SEVERITY_LOZENGE[signal.severity];
            return (
              <Box key={signal.key} padding="space.100">
                <Stack space="space.050">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance={badge.appearance}>{badge.text}</Lozenge>
                    <Text weight="bold">{signal.label}</Text>
                  </Inline>
                  <Text>{signal.summary}</Text>

                  {signal.citations.length > 0 && (
                    <Stack space="space.050">
                      {signal.citations.map((cite) => (
                        <Inline key={cite.id} space="space.050" shouldWrap>
                          <Text>• {cite.source}:</Text>
                          {cite.url ? (
                            <Link href={cite.url} openNewTab>
                              {cite.title}
                            </Link>
                          ) : (
                            <Text>{cite.title}</Text>
                          )}
                          <Text>({cite.detail})</Text>
                        </Inline>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Stack>

        <Inline space="space.100" alignBlock="center">
          {evaluation.status !== "GREEN" && (
            <Button
              appearance="danger"
              isDisabled={blocking || blockerPosted}
              onClick={handleRaiseBlocker}
            >
              {blockerPosted
                ? "Blocker Posted to Issue"
                : blocking
                  ? "Posting Blocker..."
                  : "Raise Blocker with Evidence"}
            </Button>
          )}
          <Button appearance="subtle" onClick={loadGate}>
            Re-evaluate
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
