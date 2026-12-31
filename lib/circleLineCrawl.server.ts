import "server-only";

import { getCity } from "@/lib/cities";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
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

/** A stop is about ten minutes on foot at most. Only some pubs have a measured walk, so the rest use a shorter straight line. */
const STOP_METRES = 500;
const STOP_WALK_METRES = 650;

/** The data names the lines at Edgware Road, and this page is about one of them. */
export function circleLineStationName({ name }: Station): string {
  return name.replace(/ \(.*\)$/, "");
}

/** Each station with its cheapest recent pint close by, at a pub no earlier stop used. */
export async function loadCircleLineCrawl() {
  const [details, index] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london"))]);
  if (!index?.size) throw new Error("venue dataset unavailable");
  const firstDay = regionalWindowFirstDay(Date.now(), REGIONAL_PRICE_WINDOW_DAYS);
  const used = new Set<string>();
  const stops = [];
  for (const slug of CIRCLE_LINE_LOOP) {
    const station = stationFromSlug(slug);
    if (!station) throw new Error(`circle line crawl: no station ${slug}`);
    const pub = (await stationListedPints(station, details, index, STOP_METRES)).find(({ venue, evidence, distanceMetres, street }) =>
      distanceMetres <= (street ? STOP_WALK_METRES : STOP_METRES) && !used.has(venue.id) && (evidence?.observedAt ?? "").slice(0, 10) >= firstDay) ?? null;
    if (pub) used.add(pub.venue.id);
    stops.push({ slug, station, pub });
  }
  return stops;
}
