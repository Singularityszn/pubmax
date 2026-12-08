import { PRICE_BANDS, type PriceBand } from "@/lib/priceBand";
import type { Venue } from "@/lib/venues";

// The phone map's price band chips (#3913): All, Cheap, Mid and Pricier. A
// band chip keeps the pubs whose pin wears that band's colour. It reads the
// colour the pin already has and adds no price.

export type MapPriceBandChoice = "all" | PriceBand;

export const MAP_PRICE_BAND_CHIPS: readonly { id: MapPriceBandChoice; label: string }[] = [
  { id: "all", label: "All" },
  { id: "cheap", label: "Cheap" },
  { id: "average", label: "Mid" },
  { id: "expensive", label: "Pricier" },
];

/**
 * The venues a band chip leaves on the map. "all" returns the same array.
 * `bucketFor` is the pin's colour bucket: 0 cheap, 1 average, 2 expensive.
 * A pub with no price has no band, so a band chip drops it.
 */
export function filterVenuesByPriceBand(
  venues: Venue[],
  choice: MapPriceBandChoice,
  bucketFor: (venue: Venue) => number,
): Venue[] {
  if (choice === "all") return venues;
  const bucket = PRICE_BANDS.indexOf(choice);
  return venues.filter((venue) => bucketFor(venue) === bucket);
}

// ---- The chosen band: "all" on every page load, shared by the chips and the map.

const listeners = new Set<() => void>();
let chosen: MapPriceBandChoice = "all";

export function mapPriceBandChoice(): MapPriceBandChoice {
  return chosen;
}

export function setMapPriceBandChoice(next: MapPriceBandChoice): void {
  if (next === chosen) return;
  chosen = next;
  for (const listener of listeners) listener();
}

export function subscribeMapPriceBand(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
