import "server-only";

import { stationDisplayName } from "@/lib/stationSearch";
import { cheapestAnswer } from "@/lib/answerFirst";
import { priceConfidence } from "@/lib/priceConfidence";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { stationBasePints } from "@/lib/stationBasePints.server";
import { stationMapPubs } from "@/lib/stationMapPubs.server";
import {
  FEW_LISTED_PINTS, nearbyStationPubs, STATION_RADIUS_METRES, stationPintVenues, stationsByDistance, type Station,
} from "@/lib/stationPages";
import type { IndexedVenue } from "@/lib/venueIndex";
import { venuePriceEvidence } from "@/lib/venuePriceEvidence";
import type { Venue } from "@/lib/venues";

const FURTHER_OUT_METRES = 3000;
const FURTHER_OUT_PUBS = 5;
const NEXT_STATIONS = 3;
const NEXT_STATION_METRES = 5000;

type Index = ReadonlyMap<string, IndexedVenue> | null;

function curatedPints(station: Station, details: readonly Venue[], index: Index, withinMetres?: number) {
  return nearbyStationPubs(station, stationPintVenues(details, index), withinMetres)
    .map((row) => ({ ...row, evidence: venuePriceEvidence(row.venue, row.price, true) }));
}

function straightMetres(station: Station, venue: Venue | { lat: number; lng: number }) {
  return "lat" in venue
    ? haversineMeters(station.lat, station.lng, venue.lat, venue.lng)
    : haversineMeters(station.lat, station.lng, venue.latitude, venue.longitude);
}

async function mapPints(station: Station, details: readonly Venue[], metres: number) {
  const mapPubs = await stationMapPubs(station, details, metres);
  return stationBasePints(station, mapPubs.filter((pub) => pub.listedPint).map((pub) => pub.id), metres);
}

/**
 * The listed pints within the station radius, cheapest first, as the station page prints them.
 * A guide with enough pubs of its own takes only recent prices from the national map, so an old one never leads it.
 */
export async function stationListedPints(
  station: Station, details: readonly Venue[], index: Index, withinMetres = STATION_RADIUS_METRES, now = Date.now(),
) {
  const local = curatedPints(station, details, index, withinMetres);
  const firstDay = local.length > FEW_LISTED_PINTS ? regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS) : "";
  const further = (await mapPints(station, details, withinMetres)).filter(({ evidence }) => evidence.observedAt.slice(0, 10) >= firstDay);
  return [...local, ...further]
    .sort((a, b) => a.price - b.price || a.venue.name.localeCompare(b.venue.name) || a.venue.id.localeCompare(b.venue.id));
}

/** The closest listed pints outside the station radius, nearest first. Never part of the guide's own list. */
export async function pintsFurtherOut(station: Station, details: readonly Venue[], index: Index) {
  return [...curatedPints(station, details, index, FURTHER_OUT_METRES), ...await mapPints(station, details, FURTHER_OUT_METRES)]
    .map((row) => ({ ...row, distanceMetres: straightMetres(station, row.venue) }))
    .filter((row) => row.distanceMetres > STATION_RADIUS_METRES)
    .sort((a, b) => a.distanceMetres - b.distanceMetres)
    .slice(0, FURTHER_OUT_PUBS);
}

/** Both the main guide and beer guides quote the same first row and observation. */
export function stationPintAnswer(station: Station, first: Awaited<ReturnType<typeof stationListedPints>>[number] | undefined) {
  const evidence = first?.evidence;
  const stale = Boolean(evidence?.observedAt && priceConfidence({
    priceObservedAt: Date.parse(evidence.observedAt),
  }, Date.now()).state === "stale");
  const cheapest = first ? cheapestAnswer(`pint within 1 km of ${stationDisplayName(station.name)}`, {
    priceGbp: first.price,
    venueName: first.venue.name,
    drink: evidence?.drinkLabel,
    observedAt: evidence?.observedAt,
  }) : null;
  return { cheapest, stale };
}

/** The nearest other stations whose guides list a pint, close enough to call nearby. */
export async function nextPricedStations(station: Station, details: readonly Venue[], index: Index) {
  const next = [];
  for (const other of stationsByDistance(station)) {
    if (other.distanceMetres > NEXT_STATION_METRES) break;
    const pubs = await stationListedPints(other.station, details, index);
    if (pubs[0]) next.push({ ...other, pubCount: pubs.length });
    if (next.length === NEXT_STATIONS) break;
  }
  return next;
}
