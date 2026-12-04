import type { chat } from "@forge/llm";
import { parseFacts, verbatimFacts } from "./brief.ts";
import type { CustomerText, Fact } from "../types.ts";

export type LlmDeps = { chat: typeof chat; timeoutMs: number };

const MODEL = "claude-haiku-4-5-20251001";

function prompt(input: CustomerText[]): string {
  const lines = input.map((i) => JSON.stringify({ sourceId: i.id, text: i.text.slice(0, 1000) })).join("\n");
  return [
    "Below are messages written by a customer on a support ticket, one JSON object per line.",
    "Extract up to 6 short facts the customer has already told us (device, OS, error text, steps tried, timings, etc.) so the next team does not ask again.",
    "Use only what the customer wrote. Do not guess.",
    'Reply with ONLY a JSON array of {"text": string, "sourceId": string} objects. No prose, no markdown.',
    "",
    lines,
  ].join("\n");
}

export async function extractFacts(
  input: CustomerText[],
  deps: LlmDeps,
): Promise<{ facts: Fact[]; kind: "ai" | "verbatim" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("llm timeout")), deps.timeoutMs);
    });
    const response = await Promise.race([
      deps.chat({ model: MODEL, messages: [{ role: "user", content: prompt(input) }], temperature: 0 }),
      timeout,
    ]);
    const content = response.choices[0]?.message?.content;
    const raw = Array.isArray(content)
      ? content.map((p) => (p.type === "text" ? p.text : "")).join("")
      : (content ?? "");
    const facts = parseFacts(raw, input);
    if (facts.length > 0) return { facts, kind: "ai" };
  } catch {
    // fall through to verbatim
  } finally {
    clearTimeout(timer);
  }
  return { facts: verbatimFacts(input), kind: "verbatim" };
}
