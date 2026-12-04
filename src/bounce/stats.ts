import type { Hop, Intercept, Team } from "../types.ts";

export type WorstPair = { a: Team; b: Team; count: number; issueKeys: string[] };
export type Stats = {
  caught: number; prevented: number; dismissed: number; rebounced: number;
  worstPair: WorstPair | null; open: string[];
};

export function computeStats(
  intercepts: Intercept[], hops: Hop[], range: { from: Date; to: Date },
): Stats {
  const inRange = (iso: string) => {
    const t = Date.parse(iso);
    return t >= range.from.getTime() && t <= range.to.getTime();
  };
  const ints = intercepts.filter((i) => inRange(i.createdAt));
  const pairs = new Map<string, WorstPair>();
  for (const h of hops.filter((x) => inRange(x.at))) {
    const [a, b] = h.from < h.to ? [h.from, h.to] : [h.to, h.from];
    const k = `${a}\u0000${b}`;
    const p = pairs.get(k) ?? { a, b, count: 0, issueKeys: [] };
    p.count++;
    if (!p.issueKeys.includes(h.issueKey)) p.issueKeys.push(h.issueKey);
    pairs.set(k, p);
  }
  let worstPair: WorstPair | null = null;
  for (const p of pairs.values()) {
    if (!worstPair || p.count > worstPair.count) worstPair = p;
  }
  return {
    caught: ints.length,
    prevented: ints.filter((i) => i.state === "prevented" || i.state === "prevented-manual").length,
    dismissed: ints.filter((i) => i.state === "dismissed").length,
    rebounced: ints.filter((i) => i.rebounces > 0).length,
    worstPair,
    open: ints.filter((i) => i.state === "open").map((i) => i.issueKey),
  };
}

export function idleMinutes(hops: Hop[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < hops.length; i++) {
    out.push(Math.round((Date.parse(hops[i].at) - Date.parse(hops[i - 1].at)) / 60000));
  }
  return out;
}
