import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box, Button, Heading, Inline, Link, SectionMessage, Spinner, Stack, Text,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const MAX_KEYS = 10;

const KeyLinks = ({ keys, limit }) => {
  const shown = limit ? keys.slice(0, limit) : keys;
  const more = keys.length - shown.length;
  return (
    <Inline space="space.100" shouldWrap>
      {shown.map((k) => (
        <Link key={k} href={`/browse/${k}`}>{k}</Link>
      ))}
      {more > 0 ? <Text>+{more} more</Text> : null}
    </Inline>
  );
};

const Tile = ({ label, value, keys }) => (
  <Box padding="space.200">
    <Stack space="space.050">
      <Heading size="xlarge">{String(value)}</Heading>
      <Text>{label}</Text>
      <KeyLinks keys={keys} limit={MAX_KEYS} />
    </Stack>
  </Box>
);

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState(null);
  const [seedError, setSeedError] = useState(null);

  const load = () =>
    invoke("getDashboard").then(setData).catch((e) => setError(String(e?.message ?? e)));

  useEffect(() => { load(); }, []);

  const seed = async () => {
    setSeeding(true);
    setSeedError(null);
    setSeedResult(null);
    try {
      setSeedResult(await invoke("runSeed"));
      await load();
    } catch (e) {
      setSeedError(String(e?.message ?? e));
    } finally {
      setSeeding(false);
    }
  };

  if (!data) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner />;

  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {!data.llmOk ? (
        <SectionMessage appearance="information">
          <Text>AI unavailable — briefs are using verbatim quotes</Text>
        </SectionMessage>
      ) : null}
      {data.caught === 0 ? (
        <Text>No bounces caught yet. Seed the demo, then change a ticket's Owning team twice.</Text>
      ) : (
        <Stack space="space.200">
          <Inline space="space.200" shouldWrap>
            <Tile label="Caught" value={data.caught} keys={data.keys.caught} />
            <Tile label="Routed" value={data.prevented} keys={data.keys.prevented} />
            <Tile label="Dismissed" value={data.dismissed} keys={data.keys.dismissed} />
            <Tile label="Re-bounced after decision" value={data.rebounced} keys={data.keys.rebounced} />
          </Inline>
          {data.worstPair ? (
            <Stack space="space.050">
              <Text weight="bold">
                Most frequent handoff pair: {data.worstPair.a} ↔ {data.worstPair.b} ({data.worstPair.count})
              </Text>
              <KeyLinks keys={data.worstPair.issueKeys} />
            </Stack>
          ) : null}
          {data.loopPair ? (
            <Stack space="space.050">
              <Text weight="bold">
                Most frequent loop: {data.loopPair.a} ↔ {data.loopPair.b} ({data.loopPair.count})
              </Text>
              <KeyLinks keys={data.loopPair.issueKeys} />
            </Stack>
          ) : null}
          {data.open.length > 0 ? (
            <Stack space="space.050">
              <Text weight="bold">Open intercepts</Text>
              <KeyLinks keys={data.open} />
            </Stack>
          ) : null}
        </Stack>
      )}
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" isDisabled={seeding} onClick={seed}>Seed demo</Button>
        {seeding ? <Spinner /> : null}
      </Inline>
      {seedError ? <SectionMessage appearance="error"><Text>{seedError}</Text></SectionMessage> : null}
      {seedResult ? (
        <Stack space="space.100">
          <Text>Created {seedResult.created}, reused {seedResult.reused}</Text>
          {seedResult.warnings.map((w, i) => (
            <SectionMessage key={i} appearance="warning"><Text>{w}</Text></SectionMessage>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
