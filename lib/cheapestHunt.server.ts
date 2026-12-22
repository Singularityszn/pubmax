import "server-only";

// The reads behind lib/cheapestHunt.ts, wired once.
//
// The landing and Tonight documents are prerendered (app/page.tsx and
// app/tonight/page.tsx, both force-static). Their reads run at build and on
// regeneration. About and Pint Index share the same memoised read on request.
// Every read here is an existing memoised reader: the London priced index, the UK price
// bundle and the national pub catalogue, which places a base pub inside a city
// on the map by its own point. Nothing is counted again. Hold the promise, not
// the value, so concurrent first renders share one read, and drop it on
// failure so the next render tries again: a failed read renders no claim
// rather than an invented one.

import { CITIES, type CityId } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import {
  buildCheapestHunt,
  bundleHuntPints,
  citiesWithUnnamedPints,
  huntCityPints,
  huntNeedsPubName,
  huntPlaceResolver,
  londonHuntPints,
  type CheapestHunt,
  type HuntPint,
} from "@/lib/cheapestHunt";
import boroughBoundaries from "@/data/london_boroughs_simplified.json";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { tonightCheapPintCandidates, tonightCheapPintRows, type TonightCheapPint } from "@/lib/tonightCheapPints";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { confirmedPubClosure, isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

// A failed read supplies no winners or city results. It is not an empty city.
const UNREAD: CheapestHunt = { britain: null, cities: [], londonDearest: null };

/** Every pint both lanes let stand, and the cities whose prices name no pint. */
type HuntRead = { pints: HuntPint[]; unnamedPriceCities: Set<CityId>; unavailableCities: Set<CityId> };

/** London is its 33 boroughs, read off the same boundaries the borough pages use. */
const inLondon = (lat: number, lng: number) =>
  boroughNameForPoint(lat, lng, boroughBoundaries as BoroughBoundaryCollection) !== null;

let cached: Promise<HuntRead | null> | null = null;

async function readRegionalNames(byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>) {
  const needed = new Map<CityId, string[]>();
  for (const [id, rows] of byVenue) {
    const city = cityIdFromVenueId(id);
    if (!city || !CITIES[city].enabled || isVerifiedClosedVenue(id) || confirmedPubClosure(id)) continue;
    if (!huntNeedsPubName(rows)) continue;
    if (!needed.has(city)) needed.set(city, []);
    needed.get(city)!.push(id);
  }
  const regionalPubNames = new Map<string, string>();
  const unavailableCities = new Set<CityId>();
  if (!needed.size) return { regionalPubNames, unavailableCities };
  const aliases = await loadVenueAliasResolver({ joined: false });
  await Promise.all([...needed].map(async ([city, ids]) => {
    const index = await readCityVenueIndex(CITIES[city]);
    if (aliases.status !== "ready" || !index?.size) {
      unavailableCities.add(city);
      return;
    }
    for (const id of ids) {
      if (aliases.canonical(id) !== id || aliases.retired(id)) continue;
      const pub = index.get(id)?.venue;
      if (pub?.id === id && !pub.retired && isPublicRankablePub(pub)) regionalPubNames.set(id, pub.name);
    }
  }));
  return { regionalPubNames, unavailableCities };
}

async function readHunt(): Promise<HuntRead> {
  const [venues, bundle] = await Promise.all([getPricedVenues(), ukPriceBundleRowsByVenue()]);
  const catalog = getUkNationalPubCatalog();
  if (venues.length === 0 || bundle.status === "unavailable" || catalog.status !== "ready") {
    throw new Error("a hunt read is unavailable");
  }
  const basePubs = new Map(
    catalog.pubs
      .filter((pub) => !pub.closed)
      .map((pub) => [pub.id, { name: pub.name, address: pub.address, lat: pub.lat, lng: pub.lng }] as const),
  );
  const { regionalPubNames, unavailableCities } = await readRegionalNames(bundle.byVenue);
  const resolvePlace = huntPlaceResolver({
    regionalPubNames,
    londonPubs: new Map(
      venues.map((venue) => [venue.id, { name: venue.name, address: venue.address, lat: venue.latitude, lng: venue.longitude }] as const),
    ),
    basePubs,
    inLondon,
  });
  const placeOf: typeof resolvePlace = (venueId, rows) =>
    isVerifiedClosedVenue(venueId) ? null : resolvePlace(venueId, rows);
  return {
    pints: [
      ...londonHuntPints(venues.filter((venue) => !isVerifiedClosedVenue(venue.id)), inLondon, bundle.byVenue),
      ...bundleHuntPints(bundle.byVenue, placeOf),
    ],
    unnamedPriceCities: citiesWithUnnamedPints(bundle.byVenue, placeOf),
    unavailableCities,
  };
}

/** Share one read; drop a failed read so the next render tries again. */
function loadHuntRead(): Promise<HuntRead | null> {
  cached ??= readHunt().then((read) => {
    if (read.unavailableCities.size) cached = null;
    return read;
  }).catch(() => {
    cached = null;
    return null;
  });
  return cached;
}

export async function loadCheapestHunt(): Promise<CheapestHunt> {
  const read = await loadHuntRead();
  return read && !read.unavailableCities.size ? buildCheapestHunt(read.pints, read.unnamedPriceCities) : UNREAD;
}

/**
 * One map city's pints that may stand in a "cheapest" line, cheapest first in
 * the hunt's own order (`huntCityPints`). A failed read returns null, while a
 * successful read with no eligible pints returns an empty list. This lets
 * callers retry failures without discarding valid empty results.
 */
export async function loadCityHuntPintsOrNull(cityId: CityId): Promise<HuntPint[] | null> {
  const read = await loadHuntRead();
  return read && !read.unavailableCities.has(cityId) ? huntCityPints(read.pints, cityId) : null;
}

/**
 * One city's pints that may headline "the cheapest pint" today: the hunt's
 * pints in the recent window at public pubs, cheapest first. The map card and
 * /about read this one ranking, so they name one figure. Null on a failed read.
 */
export async function loadRecentCityPintsOrNull(cityId: CityId): Promise<TonightCheapPint[] | null> {
  const [pints, venues] = await Promise.all([loadCityHuntPintsOrNull(cityId), getPricedVenues()]);
  if (!pints) return null;
  return tonightCheapPintRows(tonightCheapPintCandidates(pints, new Map(venues.map((venue) => [venue.id, venue])), new Set()));
}

export async function loadLondonHuntPintsOrNull(): Promise<HuntPint[] | null> {
  return loadCityHuntPintsOrNull("london");
}

export async function loadLondonHuntPints(): Promise<HuntPint[]> {
  return (await loadLondonHuntPintsOrNull()) ?? [];
}
