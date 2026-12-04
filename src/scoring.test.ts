import assert from "node:assert/strict";
import test from "node:test";
import { evaluateShipGate } from "./scoring.ts";
import type { RawSignals } from "./scoring.ts";
import type { SignalResult } from "./twg/client.ts";

const ok = <T>(data: T): SignalResult<T> => ({ status: "ok", data });
const unavailable = <T>(): SignalResult<T> => ({
  status: "unavailable",
  reason: "source down",
});

const passIncidents: RawSignals["incidents"] = ok([]);
const passAdr: RawSignals["adrDrift"] = ok([]);
const passRepo: RawSignals["repoMismatch"] = ok({
  jiraStatus: "In Progress",
  openPrs: [],
  mergedPrCount: 0,
});

test("critical incident scores RED", () => {
  const gate = evaluateShipGate({
    incidents: ok([
      {
        key: "INC-9",
        summary: "Payment outage",
        priority: "Critical",
        url: "https://example/INC-9",
      },
    ]),
    adrDrift: passAdr,
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "RED");
  assert.equal(gate.headline, "Do Not Ship — Critical blockers detected");
  assert.equal(gate.signals[0].severity, "block");
  assert.match(gate.blockerMarkdown, /INC-9/);
});

test("ADR drift only scores AMBER", () => {
  const gate = evaluateShipGate({
    incidents: passIncidents,
    adrDrift: ok([
      {
        id: "adr-12",
        title: "ADR-12 Payments cutover",
        updatedAt: "2026-12-01T00:00:00.000Z",
        url: "https://example/adr-12",
        modifiedAfterWorkStarted: true,
      },
    ]),
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "AMBER");
  assert.equal(gate.signals[1].severity, "warn");
  assert.match(gate.headline, /Caution/);
});

test("merged PR with In Progress scores AMBER", () => {
  const gate = evaluateShipGate({
    incidents: passIncidents,
    adrDrift: passAdr,
    repoMismatch: ok({
      jiraStatus: "In Progress",
      openPrs: [],
      mergedPrCount: 2,
    }),
  });
  assert.equal(gate.status, "AMBER");
  assert.equal(gate.signals[2].severity, "warn");
});

test("Done with open PR scores RED", () => {
  const gate = evaluateShipGate({
    incidents: passIncidents,
    adrDrift: passAdr,
    repoMismatch: ok({
      jiraStatus: "Done",
      openPrs: [{ id: "pr-1", title: "Fix checkout", url: "https://example/pr-1" }],
      mergedPrCount: 0,
    }),
  });
  assert.equal(gate.status, "RED");
  assert.equal(gate.signals[2].severity, "block");
  assert.match(gate.blockerMarkdown, /Fix checkout/);
});

test("all pass scores GREEN", () => {
  const gate = evaluateShipGate({
    incidents: passIncidents,
    adrDrift: passAdr,
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "GREEN");
  assert.equal(gate.headline, "Safe to Ship — All context checks passed");
  assert.ok(gate.signals.every((signal) => signal.severity === "pass"));
});

test("one unavailable and others pass scores GREEN", () => {
  const gate = evaluateShipGate({
    incidents: unavailable(),
    adrDrift: passAdr,
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "GREEN");
  assert.equal(gate.signals[0].severity, "unavailable");
});

test("two unavailable and one pass scores GREEN", () => {
  const gate = evaluateShipGate({
    incidents: unavailable(),
    adrDrift: unavailable(),
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "GREEN");
});

test("unavailable plus warn scores AMBER", () => {
  const gate = evaluateShipGate({
    incidents: unavailable(),
    adrDrift: ok([
      {
        id: "adr-1",
        title: "ADR-1",
        updatedAt: "2026-12-01T00:00:00.000Z",
        url: "https://example/adr-1",
        modifiedAfterWorkStarted: true,
      },
    ]),
    repoMismatch: passRepo,
  });
  assert.equal(gate.status, "AMBER");
});

test("scoring does not special-case demo issue keys", () => {
  const source = evaluateShipGate.toString();
  assert.equal(source.includes("PAY-441"), false);
  assert.equal(source.includes("PAY-442"), false);
});
