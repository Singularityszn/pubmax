// Pub crawls along a train line. The pages, the sitemap and the stretch picker share these rules.

import type { TrainCrawl } from "@/lib/planDraft";

/** A first crawl offers this many stops with a pub. */
const DEFAULT_LINE_STOPS = 5;

export type LineCrawlStop = {
  name: string;
  pub: { id: string; name: string; price: number; detail: string } | null;
};

/** Positions of the stations from one stop to another, by the service with the fewest stops. Null when no train runs through both. */
function lineStretch(routes: readonly (readonly number[])[], from: number, to: number): number[] | null {
  let best: number[] | null = null;
  const keep = (stretch: number[]) => { if (!best || stretch.length < best.length) best = stretch; };
  for (const route of routes) {
    // A service that calls twice at its middle stations runs out and back round a one-way loop, as Merseyrail does.
    const oneWay = new Set(route).size < route.length - 1;
    const loop = !oneWay && route.length > 2 && route[0] === route.at(-1);
    for (const [start, station] of route.entries()) {
      if (station !== from) continue;
      for (const [end, other] of route.entries()) {
        if (other !== to) continue;
        if (oneWay && start > end) continue;
        keep(start <= end ? route.slice(start, end + 1) : route.slice(end, start + 1).reverse());
        if (!loop) continue;
        const ring = route.slice(0, -1);
        const steps = (end - start + ring.length) % ring.length;
        keep(Array.from({ length: steps + 1 }, (_, i) => ring[(start + i) % ring.length]!));
        keep(Array.from({ length: (ring.length - steps) % ring.length + 1 }, (_, i) => ring[(start - i + ring.length * 2) % ring.length]!));
      }
    }
  }
  return best;
}

/** Every other station a train from this one reaches without a change, with the stops on the way. */
export function lineReach(routes: readonly (readonly number[])[], from: number): Map<number, number[]> {
  const direct = new Set(routes.filter((route) => route.includes(from)).flat());
  direct.delete(from);
  return new Map([...direct].flatMap((to) => {
    const stretch = lineStretch(routes, from, to);
    return stretch ? [[to, stretch] as const] : [];
  }));
}

/**
 * The stops by train between each pub and the next, for the planner to show in place of a walk.
 * `direct` holds the station pairs a timetable confirms. Any other pair stays 0, because some trains skip stops.
 */
export function trainCrawl(line: string, routes: readonly (readonly number[])[], direct: readonly (readonly number[])[], pubs: readonly { id: string; station: number }[]): TrainCrawl {
  const listed = (a: number, b: number) => direct.some((pair) => pair.includes(a) && pair.includes(b));
  return {
    line,
    pubs: pubs.map(({ id }) => id),
    stops: pubs.map(({ station }, from) => {
      const reach = lineReach(routes, station);
      return pubs.map((other, to) => Math.abs(from - to) === 1 && listed(station, other.station)
        ? (reach.get(other.station)?.length ?? 1) - 1 : 0);
    }),
  };
}

/** The finish for a new start: the old one while a direct train still goes there, otherwise a short ride. */
export function finishFrom(routes: readonly (readonly number[])[], from: number, to: number): number {
  const reach = lineReach(routes, from);
  if (reach.has(to)) return to;
  const [nearest] = [...reach].sort(([, a], [, b]) => Math.abs(a.length - DEFAULT_LINE_STOPS) - Math.abs(b.length - DEFAULT_LINE_STOPS));
  return nearest?.[0] ?? to;
}

/** How many stations a first crawl may span, so a quiet line does not open with an hour of riding. */
const DEFAULT_SPAN = 10;

/** The first crawl a line opens with: the most pubs up to five, then the shortest ride, then the lowest cost. */
export function openingStretch(routes: readonly (readonly number[])[], stops: readonly LineCrawlStop[]): { from: number; to: number } | null {
  const runs = routes.flatMap((route) => route.flatMap((from, start) => {
    if (!stops[from]?.pub) return [];
    const seen = new Set<number>();
    let cost = 0;
    return route.slice(start, start + DEFAULT_SPAN).flatMap((to, rides) => {
      const pub = stops[to]?.pub;
      if (!pub || seen.has(to) || seen.size === DEFAULT_LINE_STOPS) return [];
      seen.add(to);
      cost += pub.price;
      return [{ from, to, pubs: seen.size, rides, cost }];
    });
  }));
  const [best] = runs.sort((a, b) => b.pubs - a.pubs || a.rides - b.rides || a.cost - b.cost);
  return best && best.pubs > 1 ? { from: best.from, to: best.to } : null;
}
