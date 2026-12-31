import "server-only";

import pack from "@/data/line_crawls.json";
import { formatDistance } from "@/lib/formatDistance";
import { getCity, type CityId } from "@/lib/cities";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import type { LineCrawlStop } from "@/lib/lineCrawls";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { readRegionalPubs, REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { stationBasePints } from "@/lib/stationBasePints.server";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { stationMapPubs } from "@/lib/stationMapPubs.server";
import { stations, stationSlug, type Station } from "@/lib/stationPages";
import { readCityVenueIndex } from "@/lib/venueIndex";

type Line = (typeof pack.lines)[number];

export const lineCrawls: ReadonlyArray<Omit<Line, "city"> & { city: CityId }> = pack.lines as never;

export function lineCrawlFromSlug(slug: string) {
  return lineCrawls.find((line) => line.slug === slug) ?? null;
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

type StopPint = { id: string; name: string; price: number; drink: string | null; observedAt: string; metres: number; walk: boolean };

function stopDistance(metres: number) {
  return formatDistance(metres, { roundToMetres: 10, metres: (value) => `${value} m`, kilometres: (value) => `${value.toFixed(1)} km` });
}

async function londonPints() {
  const [details, index] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london"))]);
  if (!index?.size) throw new Error("venue dataset unavailable");
  return async (stop: Line["stations"][number]): Promise<StopPint[]> =>
    (await stationListedPints(londonStation(stop), details, index, STOP_METRES)).map(({ venue, price, evidence, distanceMetres, street }) => ({
      id: venue.id, name: venue.name, price, drink: evidence?.drinkLabel ?? null, observedAt: evidence?.observedAt ?? "", metres: distanceMetres, walk: street,
    }));
}

async function regionalPints(city: CityId) {
  const region = (await readRegionalPubs({ days: REGIONAL_PRICE_WINDOW_DAYS }))?.find((entry) => entry.city === city);
  if (!region) throw new Error(`line crawl: ${city} prices unavailable`);
  const held = region.pubs.map(({ venue }) => venue);
  return async (stop: Line["stations"][number]): Promise<StopPint[]> => {
    const own = region.pubs.flatMap(({ pint, venue }) => {
      const metres = haversineMeters(stop.lat, stop.lng, venue.latitude, venue.longitude);
      return metres <= STOP_METRES
        ? [{ id: pint.id, name: pint.name, price: pint.priceGbp, drink: pint.pintName ? formatDrinkTagName(pint.pintName) : null, observedAt: pint.observedOn, metres, walk: false }]
        : [];
    });
    const station = { ...stop, zone: 0 };
    const mapPubs = await stationMapPubs(station, held, STOP_METRES);
    const further = await stationBasePints(station, mapPubs.filter((pub) => pub.listedPint).map((pub) => pub.id), STOP_METRES);
    return [...own, ...further.map(({ venue, price, evidence, distanceMetres }) => ({
      id: venue.id, name: venue.name, price, drink: evidence.drinkLabel, observedAt: evidence.observedAt, metres: distanceMetres, walk: false,
    }))].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };
}

/** Each station with its cheapest recent pint close by, at a pub no earlier stop used. */
export async function loadLineCrawl(line: (typeof lineCrawls)[number]) {
  const pintsNear = line.city === "london" ? await londonPints() : await regionalPints(line.city);
  const firstDay = regionalWindowFirstDay(Date.now(), REGIONAL_PRICE_WINDOW_DAYS);
  const used = new Set<string>();
  const stops: (LineCrawlStop & { observedAt: string })[] = [];
  for (const station of line.stations) {
    const pub = (await pintsNear(station)).find(({ id, metres, walk, observedAt }) =>
      metres <= (walk ? STOP_WALK_METRES : STOP_METRES) && !used.has(id) && observedAt.slice(0, 10) >= firstDay);
    if (pub) used.add(pub.id);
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
