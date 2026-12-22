import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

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
  bundlePintCities,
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
import { log } from "@/lib/log";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import {
  tonightCheapPintCandidates,
  tonightCheapPintRows,
  type TonightCheapPint,
  type TonightCheapPintCandidate,
} from "@/lib/tonightCheapPints";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

// A failed read supplies no winners or city results. It is not an empty city.
const UNREAD: CheapestHunt = { britain: null, cities: [], londonDearest: null };

/** Every pint both lanes let stand, and the cities whose prices name no pint. */
type HuntRead = { pints: HuntPint[]; unnamedPriceCities: Set<CityId>; unavailableCities: Set<CityId> };

/** London is its 33 boroughs, read off the same boundaries the borough pages use. */
const inLondon = (lat: number, lng: number) =>
  boroughNameForPoint(lat, lng, boroughBoundaries as BoroughBoundaryCollection) !== null;

/**
 * What the national bundle gives the hunt. It walks every UK pub, so the Discover build works
 * it out once (scripts/build_discover_board.mjs). Closures open and end by date, so this holds
 * the closed pubs too and each read leaves them out.
 */
type BundleLane = {
  pints: HuntPint[];
  pintCities: { venueId: string; cityId: CityId }[];
  unavailableCities: CityId[];
};

let cached: Promise<HuntRead | null> | null = null;

async function readRegionalNames(byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>) {
  const needed = new Map<CityId, string[]>();
  for (const [id, rows] of byVenue) {
    const city = cityIdFromVenueId(id);
    if (!city || !CITIES[city].enabled) continue;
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

async function readHuntSources() {
  const [venues, bundle] = await Promise.all([getPricedVenues(), ukPriceBundleRowsByVenue()]);
  if (venues.length === 0 || bundle.status === "unavailable") throw new Error("a hunt read is unavailable");
  return { venues, byVenue: bundle.byVenue };
}

export async function buildHuntBundleLane(
  sources?: Awaited<ReturnType<typeof readHuntSources>>,
): Promise<BundleLane> {
  const { venues, byVenue } = sources ?? (await readHuntSources());
  const catalog = getUkNationalPubCatalog();
  if (catalog.status !== "ready") throw new Error("a hunt read is unavailable");
  const { regionalPubNames, unavailableCities } = await readRegionalNames(byVenue);
  const placeOf = huntPlaceResolver({
    regionalPubNames,
    londonPubs: new Map(
      venues.map((venue) => [venue.id, { name: venue.name, address: venue.address, lat: venue.latitude, lng: venue.longitude }] as const),
    ),
    basePubs: new Map(
      catalog.pubs.map((pub) => [pub.id, { name: pub.name, address: pub.address, lat: pub.lat, lng: pub.lng }] as const),
    ),
    inLondon,
  });
  return {
    pints: bundleHuntPints(byVenue, placeOf),
    pintCities: bundlePintCities(byVenue, placeOf),
    unavailableCities: [...unavailableCities],
  };
}

/** The prepared lane, or null where no production build made one. */
async function readPreparedLane(): Promise<BundleLane | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", "cheapest_hunt.json"), "utf8");
    const { revision, lane } = JSON.parse(raw) as { revision: string; lane: BundleLane };
    if (revision !== MAP_DATA_REVISION) throw new Error("prepared for another revision");
    return lane;
  } catch (error) {
    log("error", "cheapest_hunt.prepared_lane_unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

async function readHunt(): Promise<HuntRead> {
  const [sources, prepared] = await Promise.all([readHuntSources(), readPreparedLane()]);
  const lane = prepared ?? (await buildHuntBundleLane(sources));
  const open = ({ venueId }: { venueId: string }) => !isVerifiedClosedVenue(venueId);
  return {
    pints: [
      ...londonHuntPints(sources.venues.filter(({ id }) => !isVerifiedClosedVenue(id)), inLondon, sources.byVenue),
      ...lane.pints.filter(open),
    ],
    unnamedPriceCities: new Set(lane.pintCities.filter(open).map(({ cityId }) => cityId)),
    unavailableCities: new Set(lane.unavailableCities),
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
  const candidates = await loadCityPintCandidatesOrNull(cityId);
  return candidates && tonightCheapPintRows(candidates);
}

/** The same pints before the recent window, which moves each day. */
export async function loadCityPintCandidatesOrNull(cityId: CityId): Promise<TonightCheapPintCandidate[] | null> {
  const [pints, venues] = await Promise.all([loadCityHuntPintsOrNull(cityId), getPricedVenues()]);
  return pints && tonightCheapPintCandidates(pints, new Map(venues.map((venue) => [venue.id, venue])), new Set());
}

export async function loadLondonHuntPintsOrNull(): Promise<HuntPint[] | null> {
  return loadCityHuntPintsOrNull("london");
}

export async function loadLondonHuntPints(): Promise<HuntPint[]> {
  return (await loadLondonHuntPintsOrNull()) ?? [];
}
