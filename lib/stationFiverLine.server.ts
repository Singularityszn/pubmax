import "server-only";

import glasgow from "@/public/data/cities/glasgow/subway_stations.json";
import liverpool from "@/public/data/cities/liverpool/merseyrail_stations.json";
import manchester from "@/public/data/cities/manchester/metrolink_stations.json";
import { getCity } from "@/lib/cities";
import { comparablePint, pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { isStatedLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import { STATION_RADIUS_METRES } from "@/lib/stationPages";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";

// A pair is a specific invitation. A missing pub must not silently swap in a new one.
const pairs = [
  { city: "manchester", stops: manchester.stations, stop: "metrolink:piccadilly", pubs: ["venue-mcr-x1ehav", "venue-mcr-1cs05bu"] },
  { city: "glasgow", stops: glasgow.stations, stop: "subway:buchanan-street", pubs: ["venue-glw-1fn3mzh", "venue-glw-1b7qd04"] },
  { city: "liverpool", stops: liverpool.stations, stop: "merseyrail:lime-street", pubs: ["venue-liv-151pwoe", "venue-liv-1txl3km"] },
] as const;

export async function fiverLine() {
  const bundle = await ukPriceBundleReader();
  if (bundle.status !== "ready") return [];
  const guides = await Promise.all(pairs.map(async ({ city, stops, stop, pubs }) => {
    const station = stops.find(({ id }) => id === stop);
    if (!station) return [];
    const region = getCity(city);
    const index = await readCityVenueIndex(region);
    const choices = pubs.flatMap((id) => {
      const pin = index?.get(id)?.slimVenue;
      if (!pin || pin.id !== id || pin.retired || !isPublicRankablePub(pin)) return [];
      const metres = haversineMeters(station.lat, station.lng, pin.lat, pin.lng);
      if (!Number.isFinite(metres) || metres > STATION_RADIUS_METRES) return [];
      const price = comparablePint(pin);
      if (price == null || price > 5 || !pin.cheapestPint || !namedComparisonDrinkKey(pin.cheapestPint)) return [];
      const row = authoritativeBundleRows(bundle.rowsFor(id)).find((item) =>
        item.venueId === id && item.category === "beer" && item.standing === "listed" && isStatedLivePintBundleRow(item)
        && item.priceGbp === price && item.drinkLabel === pin.cheapestPint
        && item.sourceUrl && item.publisher === pin.priceSource && item.observedAt.slice(0, 10) === pin.priceObservedAt
        && pintObservationTime(item.observedAt) !== null);
      if (!row) return [];
      return [{ name: pin.name, href: venueMapUrl(id), metres: Math.round(metres), price,
        drink: formatDrinkTagName(pin.cheapestPint), day: row.observedAt.slice(0, 10) }];
    });
    if (choices.length !== 2) return [];
    const title = station.name.startsWith(`${region.displayName} `) ? station.name : `${station.name}, ${region.displayName}`;
    return [{ city, title, choices }];
  }));
  return guides.flat();
}
