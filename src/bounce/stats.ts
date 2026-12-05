import type { Hop, Intercept, Team } from "../types";

export type WorstPair = { a: Team; b: Team; count: number; issueKeys: string[] };
/**
 * worstPair: the most frequent handoff pair, counting every hop (one-off transfers included).
 * loopPair: the pair seen most often in A → B → A sequences on one ticket.
 */
export type Stats = {
  caught: number; prevented: number; dismissed: number; rebounced: number;
  worstPair: WorstPair | null; loopPair: WorstPair | null; open: string[];
  keys: { caught: string[]; prevented: string[]; dismissed: string[]; rebounced: string[] };
};

export function computeStats(
  intercepts: Intercept[], hops: Hop[], range: { from: Date; to: Date },
): Stats {
  const inRange = (iso: string) => {
    const t = Date.parse(iso);
    return t >= range.from.getTime() && t <= range.to.getTime();
  };
  const ints = intercepts.filter((i) => inRange(i.createdAt));
  const tally = (pairs: Map<string, WorstPair>, x: Team, y: Team, issueKey: string) => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const k = `${a}\u0000${b}`;
    const p = pairs.get(k) ?? { a, b, count: 0, issueKeys: [] };
    p.count++;
    if (!p.issueKeys.includes(issueKey)) p.issueKeys.push(issueKey);
    pairs.set(k, p);
  };
  const top = (pairs: Map<string, WorstPair>) => {
    let out: WorstPair | null = null;
    for (const p of pairs.values()) if (!out || p.count > out.count) out = p;
    return out;
  };
  const inRangeHops = hops.filter((x) => inRange(x.at));
  const pairs = new Map<string, WorstPair>();
  for (const h of inRangeHops) tally(pairs, h.from, h.to, h.issueKey);
  const loops = new Map<string, WorstPair>();
  const byIssue = new Map<string, Hop[]>();
  for (const h of inRangeHops) byIssue.set(h.issueKey, [...(byIssue.get(h.issueKey) ?? []), h]);
  for (const list of byIssue.values()) {
    list.sort((x, y) => x.at.localeCompare(y.at));
    for (let i = 1; i < list.length; i++) {
      const [p, q] = [list[i - 1], list[i]];
      if (p.to === q.from && q.to === p.from) tally(loops, p.from, p.to, q.issueKey);
    }
  }
  const worstPair = top(pairs);
  const loopPair = top(loops);
  const keysOf = (f: (i: Intercept) => boolean) => ints.filter(f).map((i) => i.issueKey);
  const keys = {
    caught: keysOf(() => true),
    prevented: keysOf((i) => i.state === "prevented" || i.state === "prevented-manual"),
    dismissed: keysOf((i) => i.state === "dismissed"),
    rebounced: keysOf((i) => i.rebounces > 0),
  };
  return {
    caught: keys.caught.length,
    prevented: keys.prevented.length,
    dismissed: keys.dismissed.length,
    rebounced: keys.rebounced.length,
    keys,
    worstPair,
    loopPair,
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
