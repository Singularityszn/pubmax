// THE CRAWL, AS PLAIN DATA, FOR THE TWO WILD CRAWL SURFACES (the Pint Line and
// the crawl receipt, docs/plans/DESIGN_UX_PLAN.md section 12).
//
// The server page builds this from the route it already renders
// (lib/wildPintLineRoute.ts) and hands it to client components on named routes.
// It is a leaf: no runtime
// import, so a client chunk that reads it pulls nothing in behind it.
//
// Two honesty rules ride with the sums here:
//   1. A stop with no listed price is left out of every total, and the count of
//      such stops is returned so the surface can say so. A planned stop the
//      dataset no longer holds counts as one: it has no price here either.
//   2. A round is a pint for every person at every priced stop. The share each
//      person pays is therefore one pint at each priced stop. The prototype
//      split five pints three ways (£10.33 each), which is not what three
//      people drinking at five pubs spend.

type WildCrawlBand = "cheap" | "average" | "expensive";

type WildCrawlPint = {
  priceGbp: number;
  /** The drink's display name, for example "Heineken". */
  drink: string;
  /** The price band (lib/priceBand.ts), or null when the figure takes none. */
  band: WildCrawlBand | null;
  /** The publisher the price row names, or null when it names none. */
  source: string | null;
  /** The London day the price was read, YYYY-MM-DD, or null when unrecorded. */
  readDay: string | null;
  /** The read day as a reader sees it, for example "2 October 2026". */
  readDayLabel: string | null;
};

export type WildCrawlStop = {
  /** The stop's place in the crawl, from 1. */
  position: number;
  name: string;
  /** [longitude, latitude], or null when we cannot place the stop. */
  point: readonly [number, number] | null;
  pint: WildCrawlPint | null;
  /** Straight-line walk from the stop before, whole minutes. Null for the first stop. */
  legMinutes: number | null;
};

export type WildCrawl = {
  name: string;
  /** The stops the crawl plans, including any the dataset no longer holds. */
  plannedStops: number;
  stops: WildCrawlStop[];
  /** Straight-line total, km, or null when a stop is missing. */
  totalKm: number | null;
  /** Straight-line total, whole minutes, or null when a stop is missing. */
  totalMinutes: number | null;
};

export const RECEIPT_MIN_PEOPLE = 1;
export const RECEIPT_MAX_PEOPLE = 8;

/** £ to whole pence, so sums never drift by a fraction of a penny. */
export function toPence(gbp: number): number {
  return Math.round(gbp * 100);
}

export function clampPeople(people: number): number {
  if (!Number.isFinite(people)) return RECEIPT_MIN_PEOPLE;
  return Math.min(RECEIPT_MAX_PEOPLE, Math.max(RECEIPT_MIN_PEOPLE, Math.round(people)));
}

export type CrawlRound = {
  people: number;
  pricedStops: number;
  /** Planned stops with no listed price, the missing stops among them. */
  unpricedStops: number;
  /** Planned stops the dataset no longer holds. Not drawn, not listed, in no total. */
  missingStops: number;
  /** One pint at each priced stop, pence. What one person drinks. */
  pintEachStopPence: number;
  /** A pint for every person at every priced stop, pence. */
  roundPence: number;
  /** The round split evenly, pence. Equal to pintEachStopPence. */
  eachPence: number;
  /** How many pints the round buys. */
  pints: number;
};

/**
 * The sums for `people` drinking at every priced stop. `plannedStops` is how
 * many stops the crawl plans (WildCrawl.plannedStops); any the dataset no
 * longer holds are counted as missing, so no surface says "every stop" over a
 * crawl that has lost one.
 */
export function crawlRound(
  stops: readonly WildCrawlStop[],
  people: number,
  plannedStops: number = stops.length,
): CrawlRound {
  const count = clampPeople(people);
  const priced = stops.filter((stop) => stop.pint && Number.isFinite(stop.pint.priceGbp) && stop.pint.priceGbp > 0);
  const pintEachStopPence = priced.reduce((sum, stop) => sum + toPence(stop.pint!.priceGbp), 0);
  const roundPence = pintEachStopPence * count;
  const missingStops = Number.isFinite(plannedStops) ? Math.max(0, Math.floor(plannedStops) - stops.length) : 0;
  return {
    people: count,
    pricedStops: priced.length,
    unpricedStops: stops.length - priced.length + missingStops,
    missingStops,
    pintEachStopPence,
    roundPence,
    eachPence: Math.round(roundPence / count),
    pints: priced.length * count,
  };
}

/** The missing stops said plainly, or null when the crawl has lost none. */
export function missingStopsText(missing: number): string | null {
  if (missing <= 0) return null;
  return missing === 1
    ? "1 planned stop is missing from our pub list, so it is not shown or counted."
    : `${missing} planned stops are missing from our pub list, so they are not shown or counted.`;
}

/** 0.4498 → "0.4 km"; under 100 m reads in metres. */
export function formatKm(km: number): string {
  if (km < 0.1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1)} km`;
}

/** "1 stop", "5 stops". */
export function stopsText(count: number): string {
  return `${count} ${count === 1 ? "stop" : "stops"}`;
}
