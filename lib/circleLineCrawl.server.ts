import "server-only";

import { getCity } from "@/lib/cities";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { stationFromSlug, type Station } from "@/lib/stationPages";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { readCityVenueIndex } from "@/lib/venueIndex";

export const CIRCLE_LINE_CRAWL_PATH = "/routes/circle-line";

/** The loop itself, clockwise from Paddington. The Hammersmith branch is not on the crawl. */
const CIRCLE_LINE_LOOP = [
  "paddington", "edgware-road-circle-district-hammersmith-and-city", "baker-street", "great-portland-street", "euston-square", "kings-cross-st-pancras",
  "farringdon", "barbican", "moorgate", "liverpool-street", "aldgate", "tower-hill", "monument", "cannon-street",
  "mansion-house", "blackfriars", "temple", "embankment", "westminster", "st-jamess-park", "victoria",
  "sloane-square", "south-kensington", "gloucester-road", "high-street-kensington", "notting-hill-gate", "bayswater",
] as const;

/** A stop stands close to its station: a crawl should not spend the night walking. */
const STOP_METRES = 500;

/** The data names the lines at Edgware Road, and this page is about one of them. */
export function circleLineStationName({ name }: Station): string {
  return name.replace(/ \(.*\)$/, "");
}

/** Each station with its cheapest listed pint close by. A pub is one stop only, so two stations never share it. */
export async function loadCircleLineCrawl() {
  const [details, index] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london"))]);
  if (!index?.size) throw new Error("venue dataset unavailable");
  const used = new Set<string>();
  const stops = [];
  for (const slug of CIRCLE_LINE_LOOP) {
    const station = stationFromSlug(slug);
    if (!station) throw new Error(`circle line crawl: no station ${slug}`);
    const pub = (await stationListedPints(station, details, index))
      .find(({ venue, distanceMetres }) => distanceMetres <= STOP_METRES && !used.has(venue.id)) ?? null;
    if (pub) used.add(pub.venue.id);
    stops.push({ slug, station, pub });
  }
  return stops;
}
