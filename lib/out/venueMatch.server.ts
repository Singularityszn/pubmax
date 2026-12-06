import "server-only";

import { venueIdMatchesCity } from "@/lib/cityVenueIds";
import type { CityId } from "@/lib/cities";
import { CITIES } from "@/lib/cities";
import {
  buildOutVenueMatchIndex,
  type OutPricedPub,
  type OutVenueMatchIndex,
} from "@/lib/out/venueMatch";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import {
  getVenueIndexSnapshot,
  readCityVenueIndex,
  type VenueIndexSnapshot,
} from "@/lib/venueIndex";

const built = new Map<CityId, OutVenueMatchIndex>();
const building = new Map<CityId, Promise<OutVenueMatchIndex | null>>();
let snapshotPromise: Promise<VenueIndexSnapshot> | null = null;

async function loadSnapshot() {
  if (!snapshotPromise) {
    snapshotPromise = getVenueIndexSnapshot().catch((error) => {
      snapshotPromise = null;
      throw error;
    });
  }
  const snapshot = await snapshotPromise;
  if (!snapshot.complete) snapshotPromise = null;
  return snapshot;
}

async function buildCityIndex(city: CityId): Promise<OutVenueMatchIndex | null> {
  const snapshot = await loadSnapshot();
  if (!snapshot.loadedCities.has(city)) return null;
  const [aliases, priced] = await Promise.all([
    loadVenueAliasResolver(),
    loadPricedPubs(city),
  ]);
  return buildOutVenueMatchIndex(
    [...snapshot.index.values()].filter(
      (venue) => venueIdMatchesCity(venue.id, city) && isPubVenueKind(venue.kind),
    ),
    aliases.canonical,
    priced,
  );
}

// The same pack the snapshot already read, so pairing costs no second file.
// A failed read only turns pairing off. It never stops the venue match.
async function loadPricedPubs(city: CityId): Promise<OutPricedPub[]> {
  let slim: Awaited<ReturnType<typeof readCityVenueIndex>> = null;
  try {
    slim = await readCityVenueIndex(CITIES[city]);
  } catch {
    return [];
  }
  const pubs: OutPricedPub[] = [];
  for (const { slimVenue } of slim?.values() ?? []) {
    if (slimVenue.retired || !isPubVenueKind(slimVenue.kind)) continue;
    if (typeof slimVenue.cheapestPrice !== "number") continue;
    if (!slimVenue.priceSource || !slimVenue.priceObservedAt) continue;
    pubs.push({
      venueId: slimVenue.id,
      name: slimVenue.name,
      lat: slimVenue.lat,
      lng: slimVenue.lng,
      priceGbp: slimVenue.cheapestPrice,
      priceSource: slimVenue.priceSource,
      priceObservedAt: slimVenue.priceObservedAt,
    });
  }
  return pubs;
}

export function loadOutVenueMatchIndex(city: CityId = "london"): Promise<OutVenueMatchIndex | null> {
  const held = built.get(city);
  if (held) return Promise.resolve(held);
  const existing = building.get(city);
  if (existing) return existing;

  const promise = buildCityIndex(city).then((index) => {
    if (index) built.set(city, index);
    return index;
  });
  building.set(city, promise);
  return promise.finally(() => {
    if (building.get(city) === promise) building.delete(city);
  });
}
