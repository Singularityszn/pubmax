import "server-only";

import { stationBasePints } from "@/lib/stationBasePints.server";
import { nearbyStationPubs, stationPintVenues, type Station } from "@/lib/stationPages";
import type { IndexedVenue } from "@/lib/venueIndex";
import { venuePriceEvidence } from "@/lib/venuePriceEvidence";
import type { Venue } from "@/lib/venues";

/** The listed pints within the station radius, cheapest first, as the station page prints them. */
export async function stationListedPints(
  station: Station,
  details: readonly Venue[],
  index: ReadonlyMap<string, IndexedVenue> | null,
) {
  const local = nearbyStationPubs(station, stationPintVenues(details, index));
  return local.length
    ? local.map((row) => ({ ...row, evidence: venuePriceEvidence(row.venue, row.price, true) }))
    : await stationBasePints(station);
}
