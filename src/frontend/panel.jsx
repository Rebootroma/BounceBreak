import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Button, ButtonGroup, Inline, Lozenge, SectionMessage, Select, Spinner, Stack, Text,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const duration = (from, to) => {
  const mins = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) return `${Math.floor(mins / 60)} h ${mins % 60} min`;
  return `${Math.floor(mins / 1440)} d`;
};

const chainOf = (hops) => (hops.length ? [hops[0].from, ...hops.map((h) => h.to)].join(" → ") : "");

const App = () => {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);

  useEffect(() => {
    invoke("getState").then(setState).catch((e) => setError(String(e?.message ?? e)));
  }, []);

  const act = async (action) => {
    setBusy(true);
    setError(null);
    try {
      const intercept = await invoke("decide", { action });
      setState((s) => ({ ...s, intercept }));
    } catch (e) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return error ? <Text>{error}</Text> : <Spinner />;
  const { hops, intercept, teams } = state;
  const errorMsg = error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null;

  if (!intercept) {
    return (
      <Stack space="space.100">
        <Text weight="bold">Hop history</Text>
        {hops.length === 0 ? <Text>No bounces yet</Text> : <Text>{chainOf(hops)}</Text>}
      </Stack>
    );
  }

  const { proposal } = intercept;
  const verbatimBanner =
    intercept.briefKind === "verbatim" ? (
      <SectionMessage appearance="information"><Text>Brief used verbatim quotes (AI unavailable)</Text></SectionMessage>
    ) : null;

  if (intercept.state !== "open") {
    const routed = intercept.state === "dismissed" ? "Dismissed" : `Routed to ${intercept.routedTo}`;
    return (
      <Stack space="space.100">
        {errorMsg}
        {verbatimBanner}
        <Text weight="bold">{routed}</Text>
        {intercept.briefKind ? (
          <Text>Brief: {intercept.briefKind === "ai" ? "AI-extracted" : "Verbatim"}</Text>
        ) : null}
        <Text>Re-bounced {intercept.rebounces} time(s) since</Text>
      </Stack>
    );
  }

  const title = `Bounced ${hops.length}× in ${duration(hops[0].at, hops[hops.length - 1].at)}`;
  const noHistory = proposal.team === null;
  const keeping = !noHistory && proposal.team === hops[hops.length - 1]?.to;
  const pickable = teams.filter((t) => t !== hops[hops.length - 1]?.to);

  return (
    <Stack space="space.150">
      {errorMsg}
      <SectionMessage appearance="warning" title={title}>
        <Stack space="space.100">
          <Text>{chainOf(hops)}</Text>
          {noHistory ? (
            <Text>No history — pick manually</Text>
          ) : keeping ? (
            <Text>Keep with {proposal.team}</Text>
          ) : (
            <Text>Proposed owner: {proposal.team}</Text>
          )}
          {!noHistory ? <Text>{proposal.why}</Text> : null}
          {proposal.evidence.length > 0 ? (
            <Stack space="space.050">
              <Button appearance="subtle" onClick={() => setShowEvidence(!showEvidence)}>
                {showEvidence ? "Hide evidence" : `Evidence (${proposal.evidence.length})`}
              </Button>
              {showEvidence
                ? proposal.evidence.map((e) => (
                    <Inline key={e.issueKey} space="space.100">
                      <Lozenge>{e.issueKey}</Lozenge>
                      <Text>{e.team}</Text>
                    </Inline>
                  ))
                : null}
            </Stack>
          ) : null}
        </Stack>
      </SectionMessage>
      {busy ? <Spinner /> : null}
      <ButtonGroup>
        {!noHistory ? (
          <Button appearance="primary" isDisabled={busy} onClick={() => act({ kind: "accept" })}>
            {keeping ? "Accept & keep" : "Accept & route"}
          </Button>
        ) : null}
        <Button isDisabled={busy} onClick={() => act({ kind: "dismiss" })}>Dismiss</Button>
      </ButtonGroup>
      <Select
        placeholder="Pick another"
        isDisabled={busy}
        options={pickable.map((t) => ({ label: t, value: t }))}
        onChange={(o) => o && act({ kind: "pick", team: o.value })}
      />
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
