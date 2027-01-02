import "server-only";

import directPack from "@/data/line_crawl_direct.json";
import pack from "@/data/line_crawls.json";
import { formatDistance } from "@/lib/formatDistance";
import { getCity, type CityId } from "@/lib/cities";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import type { LineCrawlStop } from "@/lib/lineCrawls";
import { samePremises } from "@/lib/londonBasePubs.server";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { readRegionalPubs } from "@/lib/regionalPubPints.server";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPriceWindow";
import { stationBasePints } from "@/lib/stationBasePints.server";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { stationMapPubs } from "@/lib/stationMapPubs.server";
import { stationPintVenues, stations, stationSlug, type Station } from "@/lib/stationPages";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

type Line = (typeof pack.lines)[number];

export const lineCrawls: ReadonlyArray<Omit<Line, "city"> & { city: CityId }> = pack.lines as never;

export function lineCrawlFromSlug(slug: string) {
  return lineCrawls.find((line) => line.slug === slug) ?? null;
}

/** The station pairs, as positions, that a timetable shows one train calling at through the afternoon and evening. */
export function directPairs(line: (typeof lineCrawls)[number]): number[][] {
  const pairs: Record<string, string[][]> = directPack.lines;
  const at = (name: string) => line.stations.findIndex((station) => station.name === name);
  return (pairs[line.slug] ?? []).map((pair) => pair.map(at)).filter((pair) => !pair.includes(-1));
}

export function lineCrawlPath(slug: string) {
  return `/routes/${slug}` as const;
}

/** A stop is about ten minutes on foot at most. Only some pubs have a measured walk, so the rest use a shorter straight line. */
const STOP_METRES = 500;
const STOP_WALK_METRES = 650;
/** One station can have several entrances, and each line names its own. */
const SAME_STATION_METRES = 400;

/** The London guide for this station, or the line's own point where the guides do not reach. */
function londonStation(stop: Line["stations"][number]): Station {
  const slug = stationSlug(stop.name.replace(/&/g, "and"));
  const [nearest] = stations.flatMap((station) => {
    const metres = haversineMeters(stop.lat, stop.lng, station.lat, station.lng);
    return metres <= SAME_STATION_METRES && stationSlug(station.name).startsWith(slug) ? [{ station, metres }] : [];
  }).sort((a, b) => a.metres - b.metres);
  return nearest?.station ?? { ...stop, zone: 0 };
}

type StopPint = { id: string; name: string; lat: number; lng: number; price: number; drink: string | null; observedAt: string; metres: number; walk: boolean };
type PintsNear = (stop: Line["stations"][number]) => Promise<StopPint[]>;

function stopDistance(metres: number) {
  return formatDistance(metres, { roundToMetres: 10, metres: (value) => `${value} m`, kilometres: (value) => `${value.toFixed(1)} km` });
}

async function londonPints(): Promise<PintsNear> {
  const [details, index] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london"))]);
  if (!index?.size) throw new Error("venue dataset unavailable");
  const venues = stationPintVenues(details, index);
  const pintsAt = new Map<Station, Promise<StopPint[]>>();
  // The planner takes pubs only, so a bar that a station guide lists stays off a crawl.
  const readPints = async (station: Station) => (await stationListedPints(station, venues, null, STOP_METRES))
    .filter(({ venue }) => isPublicRankablePub(venue)).map(({ venue, price, evidence, distanceMetres, street }) => ({
      id: venue.id, name: venue.name, ...("lat" in venue ? { lat: venue.lat, lng: venue.lng } : { lat: venue.latitude, lng: venue.longitude }),
      price, drink: evidence?.drinkLabel ?? null, observedAt: evidence?.observedAt ?? "", metres: distanceMetres, walk: street,
    }));
  return (stop) => {
    const station = londonStation(stop);
    const pints = pintsAt.get(station) ?? readPints(station);
    pintsAt.set(station, pints);
    return pints;
  };
}

async function regionalPints(city: CityId, regions: ReturnType<typeof readRegionalPubs>): Promise<PintsNear> {
  const read = await regions;
  if (!read) throw new Error(`line crawl: ${city} prices unavailable`);
  // A city whose prices have all aged out has no entry. That is an empty list, not a failed read.
  const pubs = read.find((entry) => entry.city === city)?.pubs ?? [];
  const held = pubs.map(({ venue }) => venue);
  return async (stop) => {
    const own = pubs.flatMap(({ pint, venue }) => {
      const metres = haversineMeters(stop.lat, stop.lng, venue.latitude, venue.longitude);
      return metres <= STOP_METRES
        ? [{ id: pint.id, name: pint.name, lat: venue.latitude, lng: venue.longitude, price: pint.priceGbp, drink: pint.pintName ? formatDrinkTagName(pint.pintName) : null, observedAt: pint.observedOn, metres, walk: false }]
        : [];
    });
    const station = { ...stop, zone: 0 };
    const mapPubs = await stationMapPubs(station, held, STOP_METRES);
    const further = await stationBasePints(station, mapPubs, STOP_METRES);
    return [...own, ...further.map(({ venue, price, evidence, distanceMetres }) => ({
      id: venue.id, name: venue.name, lat: venue.lat, lng: venue.lng, price, drink: evidence.drinkLabel, observedAt: evidence.observedAt, metres: distanceMetres, walk: false,
    }))].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };
}

/** One read of the price packs, shared by every line that a caller loads. */
export function lineCrawlLoader() {
  let london: ReturnType<typeof londonPints> | undefined;
  let regions: ReturnType<typeof readRegionalPubs> | undefined;
  return async (line: (typeof lineCrawls)[number]) => lineCrawlStops(line, line.city === "london"
    ? await (london ??= londonPints())
    : await regionalPints(line.city, regions ??= readRegionalPubs({ days: REGIONAL_PRICE_WINDOW_DAYS })));
}

/** Each station with its cheapest recent pint close by, at a pub no earlier stop used. */
async function lineCrawlStops(line: (typeof lineCrawls)[number], pintsNear: PintsNear) {
  const firstDay = regionalWindowFirstDay(Date.now(), REGIONAL_PRICE_WINDOW_DAYS);
  const used: StopPint[] = [];
  const stops: (LineCrawlStop & { observedAt: string })[] = [];
  for (const station of line.stations) {
    const pub = (await pintsNear(station)).find((pint) =>
      pint.metres <= (pint.walk ? STOP_WALK_METRES : STOP_METRES) && pint.observedAt.slice(0, 10) >= firstDay
      && !used.some((other) => other.id === pint.id || samePremises(other, pint)));
    if (pub) used.push(pub);
    stops.push({
      name: station.name,
      observedAt: pub?.observedAt ?? "",
      pub: pub ? {
        id: pub.id, name: pub.name, price: pub.price,
        detail: `${stopDistance(pub.metres)} ${pub.walk ? "estimated walk" : "in a straight line"}.${pub.drink ? ` ${pub.drink}.` : ""}`,
      } : null,
    });
  }
  return stops;
}
