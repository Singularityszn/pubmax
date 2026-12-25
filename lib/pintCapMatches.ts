import { pintCapQualification as qualifyPintCap, qualifyPintPrice, type PintCapSignals } from "@/lib/comparableVenuePint";
export { type PintCapQualification } from "@/lib/comparableVenuePint";
import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { type Venue } from "@/lib/venues";

export function pintCapQualification(
  venue: Parameters<typeof qualifyPintCap>[0],
  maxPrice: number,
  signal?: Parameters<typeof qualifyPintCap>[2],
) {
  return qualifyPintCap(venue, maxPrice, signal, false);
}

/**
 * The pubs a pint price cap keeps. While the budget card is open the pins over
 * the cap fade and stay drawn, but they do not match the filter.
 */
export function venuesWithinPintCap(venues: Venue[], maxPrice: number, pintSignals: PintCapSignals): Venue[] {
  if (!hasPintPriceCap(maxPrice)) return venues;
  return venues.filter((venue) => pintCapQualification(venue, maxPrice, pintSignals.get(venue.id)) !== "over");
}

export type PintCapMatches = {
  cap: number;
  priced: number;
  unknown: number;
};

export function pintCapMatches(venues: readonly Venue[], maxPrice: number | null, pintSignals: PintCapSignals | null = null): PintCapMatches | null {
  if (maxPrice === null) return null;
  let priced = 0;
  let unknown = 0;
  for (const venue of venues) {
    const qualification = qualifyPintPrice(venue, maxPrice, pintSignals?.get(venue.id), false);
    if (qualification === "unknown") unknown += 1;
    else if (qualification === "match") priced += 1;
  }
  return { cap: maxPrice, priced, unknown };
}

/** A failed or pending read is missing data, not a zero result, so it gets no summary. */
export function settledPintCapMatches(
  venues: readonly Venue[],
  maxPrice: number | null,
  reads: { settled: boolean; failed: boolean },
  pintSignals: PintCapSignals | null = null,
): PintCapMatches | null {
  return reads.settled && !reads.failed ? pintCapMatches(venues, maxPrice, pintSignals) : null;
}

export type PintCapMatchPart = string | { figure: string };

export function pintCapMatchLines(matches: PintCapMatches): { priced: PintCapMatchPart[]; unknown: PintCapMatchPart[] | null } {
  const cap = { figure: pintPriceCapFigure(matches.cap) };
  // The count is over the full filtered results, not the pubs in the current
  // view or the list beside the control, so the copy names that scope. "In
  // these results" read as the list on screen and contradicted it.
  const priced = matches.priced === 0
    ? ["No pub in the full results has a recorded pint at or under ", cap, ". Try a higher limit or fewer filters."]
    : [{ figure: matches.priced.toLocaleString("en-GB") }, ` ${matches.priced === 1 ? "pub in the full results has" : "pubs in the full results have"} a recorded pint at or under `, cap, "."];
  if (matches.unknown === 0) return { priced, unknown: null };
  return {
    priced,
    unknown: [
      { figure: matches.unknown.toLocaleString("en-GB") },
      ` ${matches.unknown === 1 ? "pub in the full results has" : "pubs in the full results have"} no comparable pint price. ${matches.unknown === 1 ? "The cap does not exclude it." : "The cap does not exclude them."}`,
    ],
  };
}
