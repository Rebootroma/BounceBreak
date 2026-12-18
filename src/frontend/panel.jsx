import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Button, ButtonGroup, Inline, Link, SectionMessage, Select, Spinner, Stack, Text,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { handoffTitle } from "../bounce/hops";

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
  const [pending, setPending] = useState(null);

  const load = () => {
    setError(null);
    invoke("getState").then(setState).catch((e) => setError(String(e?.message ?? e)));
  };
  useEffect(load, []);

  const act = async (action) => {
    setPending(null);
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
        {/* The hop trigger runs a few seconds after the field change, so the panel cannot see it on first load. */}
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Stack>
    );
  }

  const { proposal } = intercept;
  const verbatimBanner =
    intercept.briefKind === "verbatim" && intercept.briefPosted !== false ? (
      <SectionMessage appearance="information"><Text>Brief used verbatim quotes (AI unavailable)</Text></SectionMessage>
    ) : null;

  if (intercept.state !== "open") {
    const routed = intercept.state === "dismissed" ? "Dismissed" : `Routed to ${intercept.routedTo}`;
    const briefMissing =
      intercept.state !== "dismissed" && intercept.briefPosted === false ? (
        <SectionMessage appearance="warning">
          <Text>Routed, but the handoff brief was not posted. Add it manually or contact an admin.</Text>
        </SectionMessage>
      ) : null;
    return (
      <Stack space="space.100">
        {errorMsg}
        {briefMissing}
        {verbatimBanner}
        <Text weight="bold">{routed}</Text>
        {intercept.briefKind && intercept.briefPosted !== false ? (
          <Text>Brief: {intercept.briefKind === "ai" ? "AI-extracted" : "Verbatim"}</Text>
        ) : null}
        <Text>Re-bounced {intercept.rebounces} time(s) since the decision</Text>
      </Stack>
    );
  }

  const title = handoffTitle(hops);
  const span = `${hops.length} handoffs in ${duration(hops[0].at, hops[hops.length - 1].at)}`;
  const noHistory = proposal.team === null;
  const keeping = !noHistory && proposal.team === hops[hops.length - 1]?.to;
  const pickable = teams.filter((t) => t !== hops[hops.length - 1]?.to);
  const evidenceTotal = proposal.evidenceTotal ?? proposal.evidence.length;

  return (
    <Stack space="space.150">
      {errorMsg}
      <SectionMessage appearance="warning" title={title}>
        <Stack space="space.100">
          <Text>{chainOf(hops)}</Text>
          <Text>{span}</Text>
          {noHistory ? (
            <Text>{proposal.why || "No history — pick manually"}</Text>
          ) : keeping ? (
            <Text>Keep with {proposal.team}</Text>
          ) : (
            <Text>Proposed owner: {proposal.team}</Text>
          )}
          {!noHistory ? <Text>{proposal.why}</Text> : null}
          {proposal.evidence.length > 0 ? (
            <Stack space="space.050">
              <Text weight="bold">
                {evidenceTotal > proposal.evidence.length
                  ? `Evidence (showing ${proposal.evidence.length} of ${evidenceTotal})`
                  : `Evidence (${proposal.evidence.length})`}
              </Text>
              <Inline space="space.100" shouldWrap>
                {proposal.evidence.map((e) => (
                  <Link key={e.issueKey} href={`/browse/${e.issueKey}`} openNewTab>{e.issueKey}</Link>
                ))}
              </Inline>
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
        value={pending ? { label: pending, value: pending } : null}
        options={pickable.map((t) => ({ label: t, value: t }))}
        onChange={(o) => setPending(o ? o.value : null)}
      />
      {pending ? (
        <Stack space="space.100">
          <Text>Route to {pending}?</Text>
          <ButtonGroup>
            <Button appearance="primary" isDisabled={busy} onClick={() => act({ kind: "pick", team: pending })}>Confirm</Button>
            <Button isDisabled={busy} onClick={() => setPending(null)}>Cancel</Button>
          </ButtonGroup>
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
