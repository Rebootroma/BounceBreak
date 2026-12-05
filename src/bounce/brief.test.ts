import test from "node:test";
import assert from "node:assert/strict";
import { customerInput, isOwnComment, parseFacts, verbatimFacts, briefAdf, formatTime, needsFieldWrite, routingLine } from "./brief";
import { extractFacts } from "./llm";
import type { CustomerText, Hop } from "../types";

const issue = { description: "VPN fails on my laptop", created: "2026-12-01T09:00:00.000Z" };
const comments = [
  { id: "c1", created: "2026-12-01T10:00:00.000Z", public: true, authorAccountId: "cust", text: "Windows 11, Cisco client" },
  { id: "c2", created: "2026-12-01T11:00:00.000Z", public: false, authorAccountId: "agent", text: "internal note" },
  { id: "c3", created: "2026-12-01T12:00:00.000Z", public: true, authorAccountId: "app", text: "BounceBreak handoff brief Network → Desktop" },
  { id: "c5", created: "2026-12-01T12:30:00.000Z", public: true, authorAccountId: "app", text: "BounceBreak SLA exception brief Summary" },
  { id: "c7", created: "2026-12-01T12:35:00.000Z", public: true, authorAccountId: "app", text: "BounceBreak handoff exception brief Summary" },
  { id: "c6", created: "2026-12-01T12:40:00.000Z", public: true, authorAccountId: "app", text: "I'm on macOS 15.1." },
  { id: "c4", created: "2026-12-01T13:00:00.000Z", public: true, authorAccountId: "cust", text: "Still failing" },
];
const input: CustomerText[] = [
  { id: "description", at: "2026-12-01T09:00:00.000Z", text: "VPN fails", source: "description" },
  { id: "c1", at: "2026-12-01T10:00:00.000Z", text: "Windows 11", source: "comment" },
];
const hops: Hop[] = [
  { id: "h1", issueKey: "H-1", from: "Network", to: "Desktop", actorAccountId: null, at: "2026-12-01T10:00:00.000Z" },
  { id: "h2", issueKey: "H-1", from: "Desktop", to: "Network", actorAccountId: null, at: "2026-12-01T11:00:00.000Z" },
];

test("customerInput drops internal and own-brief comments, keeps app-authored customer text, newest first", () => {
  const out = customerInput(issue, comments);
  assert.deepEqual(out.map((c) => c.id), ["c4", "c6", "c1", "description"]);
  assert.equal(out[3].source, "description");
  assert.equal(out[3].at, issue.created);
});

test("isOwnComment recognises current and legacy headers", () => {
  assert.equal(isOwnComment("  BounceBreak handoff brief x"), true);
  assert.equal(isOwnComment("BounceBreak handoff exception brief"), true);
  assert.equal(isOwnComment("BounceBreak SLA exception brief"), true);
  assert.equal(isOwnComment("My VPN is down"), false);
});

test("customerInput skips null description", () => {
  const out = customerInput({ description: null, created: issue.created }, []);
  assert.deepEqual(out, []);
});

test("parseFacts returns [] on garbage", () => {
  assert.deepEqual(parseFacts("not json", input), []);
});

test("parseFacts drops unknown sourceId and copies at", () => {
  const raw = JSON.stringify([{ text: "Windows", sourceId: "c1" }, { text: "Windows", sourceId: "zzz" }]);
  assert.deepEqual(parseFacts(raw, input), [{ text: "Windows", sourceId: "c1", at: "2026-12-01T10:00:00.000Z" }]);
});

test("parseFacts caps at 6", () => {
  const raw = JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ text: `Windows ${i}`, sourceId: "c1" })));
  assert.equal(parseFacts(raw, input).length, 6);
});

test("parseFacts tolerates json fence", () => {
  const raw = '```json\n[{"text":"Windows 11","sourceId":"c1"}]\n```';
  assert.equal(parseFacts(raw, input).length, 1);
});

test("verbatimFacts truncates to 200 and caps at 6", () => {
  const many = Array.from({ length: 8 }, (_, i): CustomerText => ({ id: `c${i}`, at: "t", text: "x".repeat(300), source: "comment" }));
  const out = verbatimFacts(many);
  assert.equal(out.length, 6);
  assert.equal(out[0].text.length, 200);
});

test("extractFacts falls back when chat throws", async () => {
  const chat = (async () => { throw new Error("boom"); }) as never;
  const r = await extractFacts(input, { chat, timeoutMs: 1000 });
  assert.equal(r.kind, "verbatim");
  assert.ok(r.facts.length > 0);
});

test("extractFacts falls back on timeout", async () => {
  const chat = (() => new Promise(() => {})) as never;
  const r = await extractFacts(input, { chat, timeoutMs: 20 });
  assert.equal(r.kind, "verbatim");
});

test("extractFacts falls back on empty parse", async () => {
  const chat = (async () => ({ choices: [{ message: { content: "nope" } }] })) as never;
  const r = await extractFacts(input, { chat, timeoutMs: 1000 });
  assert.equal(r.kind, "verbatim");
});

test("extractFacts returns ai facts", async () => {
  const chat = (async () => ({ choices: [{ message: { content: '[{"text":"Windows 11","sourceId":"c1"}]' } }] })) as never;
  const r = await extractFacts(input, { chat, timeoutMs: 1000 });
  assert.equal(r.kind, "ai");
  assert.equal(r.facts[0].text, "Windows 11");
});

const flat = (n: unknown): string[] => {
  const o = n as { text?: string; content?: unknown[] };
  return [...(o.text ? [o.text] : []), ...(o.content ?? []).flatMap(flat)];
};

test("briefAdf verbatim", () => {
  const facts = [{ text: "VPN fails", sourceId: "description", at: "2026-12-01T09:05:00.000Z" }];
  const lines = flat(briefAdf({ hops, routedTo: "Network", facts, kind: "verbatim", routing: "Routed to Network — 4 of 5 similar" }));
  assert.ok(lines.includes("BounceBreak handoff brief"));
  assert.ok(lines.includes("Network → Desktop → Network"));
  assert.ok(lines.includes("Routed to Network — 4 of 5 similar"));
  assert.ok(lines.includes("Quoted from the request and public replies (verbatim)"));
  assert.ok(lines.includes("VPN fails (description 09:05 UTC)"));
});

test("briefAdf ai", () => {
  const facts = [{ text: "Windows 11", sourceId: "c1", at: "2026-12-01T10:00:00.000Z" }];
  const lines = flat(briefAdf({ hops, routedTo: "Network", facts, kind: "ai", routing: "Routed to Network — w" }));
  assert.ok(lines.includes("Already in the request and public replies (don't re-ask)"));
  assert.ok(!lines.some((l) => l.startsWith("Customer")));
  assert.ok(lines.includes("AI-extracted"));
  assert.ok(lines.includes("Windows 11 (comment 10:00 UTC)"));
});

test("parseFacts keeps paraphrase, drops unrelated text for real sourceId", () => {
  const src: CustomerText[] = [{ id: "c1", at: "t", text: "I'm on macOS 15.1.", source: "comment" }];
  const raw = JSON.stringify([
    { text: "OS: macOS 15.1", sourceId: "c1" },
    { text: "Customer is in Berlin", sourceId: "c1" },
  ]);
  assert.deepEqual(parseFacts(raw, src).map((f) => f.text), ["OS: macOS 15.1"]);
});

test("extractFacts handles array-form content", async () => {
  const chat = (async () => ({ choices: [{ message: { content: [{ type: "text", text: '[{"text":"Windows 11","sourceId":"c1"}]' }] } }] })) as never;
  const r = await extractFacts(input, { chat, timeoutMs: 1000 });
  assert.equal(r.kind, "ai");
});

test("formatTime labels UTC and shows raw value for bad dates", () => {
  assert.equal(formatTime("2026-12-01T09:05:00.000Z"), "09:05 UTC");
  assert.equal(formatTime("not a date"), "not a date");
  assert.equal(formatTime(""), "unknown time");
});

test("briefAdf does not throw on a bad date", () => {
  const facts = [{ text: "x", sourceId: "c1", at: "" }];
  const lines = flat(briefAdf({ hops, routedTo: "Network", facts, kind: "ai", routing: "r" }));
  assert.ok(lines.includes("x (comment unknown time)"));
});

test("needsFieldWrite compares against the live team", () => {
  assert.equal(needsFieldWrite(null, "Desktop"), true);
  assert.equal(needsFieldWrite("Network", "Desktop"), true);
  assert.equal(needsFieldWrite("Desktop", "Desktop"), false);
});

test("routingLine: accept routes or keeps by live team", () => {
  const proposal = { team: "Desktop" as const, why: "4 of 5" };
  assert.equal(routingLine({ routedTo: "Desktop", how: "accept", currentTeam: "Network", proposal }), "Routed to Desktop — 4 of 5");
  assert.equal(routingLine({ routedTo: "Desktop", how: "accept", currentTeam: "Desktop", proposal }), "Kept with Desktop — 4 of 5");
});

test("routingLine: pick never prints the proposal reason as its own", () => {
  const proposal = { team: "Identity" as const, why: "resolved 4 of 5" };
  assert.equal(
    routingLine({ routedTo: "Desktop", how: "pick", currentTeam: "Network", proposal }),
    "Routed to Desktop — picked by agent (proposal was Identity: resolved 4 of 5)",
  );
  assert.equal(
    routingLine({ routedTo: "Desktop", how: "pick", currentTeam: "Network", proposal: { team: null, why: "No history — pick manually" } }),
    "Routed to Desktop — picked by agent",
  );
  assert.equal(routingLine({ routedTo: "Identity", how: "pick", currentTeam: "Network", proposal }), "Routed to Identity — resolved 4 of 5");
});
