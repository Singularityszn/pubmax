import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
// The arrival: national figure to "what about my patch" in one tap.
//
// Someone lands on the Pint Index from a press link or a shared card. They read
// one interesting number about London and then, today, have nowhere obvious to
// go that is about THEM. This module decides what that one tap offers.
//
// Three rules shape it:
//   • No wall. No account, no location permission, no modal. A tap on an area
//     is the whole interaction, and it works on a first visit with no state.
//   • Land somewhere real. The tap opens the map ON the cheapest eligible pint
//     in that area, selected, with its price and provenance in
//     the sheet. A `?q=` browse leaves the phone looking at all of London, and
//     an area with almost nothing priced in it is not worth a tap either
//     (MIN_ARRIVAL_PRICED_PUBS).
//   • Area links open map prices. The league uses the same price per pub.

import type { Route } from "next";
import { canonicalBorough, slugifyBorough } from "@/lib/boroughs";
import type { Venue } from "@/lib/venues";

/** Below this the map view is too thin to be worth a tap. */
export const MIN_ARRIVAL_PRICED_PUBS = 8;

/** How many areas the strip offers before deferring to the full borough list. */
const ARRIVAL_AREA_LIMIT = 8;

/** The query param a Pint Index arrival carries onto the map. */
export const ARRIVAL_PARAM = "from";
export const ARRIVAL_PARAM_VALUE = "pint-index";

export type ArrivalArea = {
  slug: string;
  name: string;
  /** Pubs in the area with a hunt-eligible price on the map. */
  pricedCount: number;
  /** The cheapest of them, and the pub the tap opens on. */
  cheapestGbp: number;
  cheapestVenueId: string;
};

/** One pub with a hunt-eligible pint in a real borough. */
export type ArrivalPub = { id: string; borough: string; priceGbp: number };

export function arrivalPubs(venues: readonly Venue[], pints: readonly { venueId: string; priceGbp: number }[]): ArrivalPub[] {
  const eligible = new Set(pints.map((pint) => `${pint.venueId}:${pint.priceGbp}`));
  return venues.flatMap((venue) => {
    const price = comparableVenuePint(venue, null, false);
    if (price === null || !venue.id || !isPublicRankablePub(venue) || !eligible.has(`${venue.id}:${price}`)) return [];
    const borough = canonicalBorough(venue);
    return borough ? [{ id: venue.id, borough, priceGbp: price }] : [];
  });
}

/**
 * Only exact venue-price pairs from the supplied hunt pints qualify.
 * Ties on price break on venue id so the pub a chip opens is stable between renders.
 */
export function arrivalAreas(pubs: readonly ArrivalPub[], limit = ARRIVAL_AREA_LIMIT): ArrivalArea[] {
  const areas = new Map<string, ArrivalArea>();
  for (const { id, borough: name, priceGbp: price } of pubs) {
    const slug = slugifyBorough(name);
    const entry = areas.get(slug)
      ?? { slug, name, pricedCount: 0, cheapestGbp: price, cheapestVenueId: id };
    entry.pricedCount += 1;
    if (price < entry.cheapestGbp || (price === entry.cheapestGbp && id < entry.cheapestVenueId)) {
      entry.cheapestGbp = price;
      entry.cheapestVenueId = id;
    }
    areas.set(slug, entry);
  }
  return [...areas.values()]
    .filter((area) => area.pricedCount >= MIN_ARRIVAL_PRICED_PUBS)
    .sort((a, b) => b.pricedCount - a.pricedCount || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}

/**
 * Where a chip goes: the map, opened on that area's cheapest eligible pint
 * with its sheet up, plus the arrival marker the map reads to record that the
 * tap landed. `sel` is deliberate rather than the `?q=` area browse the
 * borough pages use: a selection owns the camera and frames a real street, and
 * a phone that arrives looking at the whole of London has not answered
 * "what about my area" at all.
 */
export function arrivalMapHref(area: ArrivalArea): Route {
  const params = new URLSearchParams({
    sel: area.cheapestVenueId,
    [ARRIVAL_PARAM]: ARRIVAL_PARAM_VALUE,
  });
  return `/map?${params.toString()}`;
}

/** Did this map view come from the Pint Index? Reads a raw `location.search`. */
export function isPintIndexArrival(search: string): boolean {
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).get(ARRIVAL_PARAM) === ARRIVAL_PARAM_VALUE;
}
