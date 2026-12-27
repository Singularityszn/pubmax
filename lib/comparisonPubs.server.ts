import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { enabledCityContainingPoint, getCity } from "@/lib/cities";
import { searchCuratedVenues } from "@/lib/curatedVenueSearch.server";
import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { haversineKm } from "@/lib/haversine";
import { readMapSearchIndex } from "@/lib/mapOpeningSearch.server";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { currencyForVenueId } from "@/lib/formatGbp";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { searchUkNationalPubs, ukNationalPubsNear } from "@/lib/ukNationalPubSearch.server";
import { ukPlaceNear } from "@/lib/ukPlaceIndex.server";
import { lookupCanonicalVenue, readCityVenueIndex, type VenueRef } from "@/lib/venueIndex";
import { isBusinessVenueKind, isNonPublicVenue, isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl, venueShareMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { LngLat } from "@/lib/walkRoute";

type FoundPub = { status: "found"; canonicalId: string; venue: VenueRef; address?: string };
export type ComparisonLookup =
  | FoundPub
  | { status: "unknown" | "unavailable"; canonicalId: string };

// Map search already resolves streets and postcodes for otherwise identical labels.
let branchAddresses: Promise<Map<string, string>> | undefined;

export function loadComparisonAddresses() {
  branchAddresses ??= readMapSearchIndex().then((index) => {
    const addresses = new Map<string, string>();
    for (const { id, street, postcode, area } of index.venues) {
      if (street || postcode) addresses.set(id, [street, area, postcode].filter(Boolean).join(", "));
    }
    return addresses;
  }).catch(() => {
    // Keep the pub and its area available, then retry the optional labels on the next request.
    branchAddresses = undefined;
    return new Map<string, string>();
  });
  return branchAddresses;
}

function isCurrentPubId(id: string) {
  return canonicalBundledVenueId(id) === id && !isVerifiedClosedVenue(id);
}

function isCurrentListing(lookup: ComparisonLookup): lookup is FoundPub {
  return lookup.status === "found" && lookup.venue?.id === lookup.canonicalId
    && !lookup.venue.retired && isCurrentPubId(lookup.canonicalId);
}

export function isComparisonPub(lookup: ComparisonLookup): lookup is FoundPub {
  return isCurrentListing(lookup) && isPublicRankablePub(lookup.venue);
}

/** A pub or bar on the UK and Irish map that its operator can claim and run in PubMaxx for Business. */
export function isBusinessVenue(lookup: ComparisonLookup): lookup is FoundPub {
  return isCurrentListing(lookup) && isBusinessVenueKind(lookup.venue.kind) && !isNonPublicVenue(lookup.venue);
}

export function comparisonMapHref({ id, lat, lng }: VenueRef) {
  return isNationalBaseVenueId(id)
    ? venueShareMapUrl(id, formatSelectionHint(lat, lng))
    : venueMapUrl(id);
}

// The canonical index also serves historical references. Resolve aliases
// before deciding if a pub can participate in a new comparison.
async function lookupComparisonVenue(id: string): Promise<ComparisonLookup> {
  const lookup = await lookupCanonicalVenue(id);
  if (lookup.status === "found" && isVerifiedClosedVenue(lookup.canonicalId)) {
    return { status: "unknown", canonicalId: lookup.canonicalId };
  }
  return lookup;
}

export async function comparisonPubs(ids: readonly string[]): Promise<ComparisonLookup[]> {
  const canonical = ids.map(canonicalBundledVenueId);
  const national = canonical.filter(isNationalBaseVenueId);
  const base = national.length ? await lookupUkBasePubs(national) : null;
  return Promise.all(canonical.map(async (id, index): Promise<ComparisonLookup> => {
    const original = ids[index]!;
    if (isVerifiedClosedVenue(original) || (original !== id && isVerifiedClosedVenue(id))) {
      return { status: "unknown", canonicalId: id };
    }
    if (!isNationalBaseVenueId(id)) return lookupComparisonVenue(id);
    const found = base?.get(id);
    if (found?.status !== "ready") {
      return { status: found?.status === "unavailable" ? "unavailable" : "unknown", canonicalId: id };
    }
    const pub = found.pub;
    if (pub.id !== id) return { status: "unknown", canonicalId: id };
    if (pub.curatedVenueId) return lookupComparisonVenue(pub.curatedVenueId);
    if (pub.unnamed) return { status: "unknown", canonicalId: pub.id };
    return { status: "found", canonicalId: pub.id, address: pub.address,
      venue: { id: pub.id, name: pub.name, lat: pub.lat, lng: pub.lng, kind: pub.kind, borough: "" } };
  }));
}

/** A pub with no address still says roughly where it is, from its own coordinates and our place index. Never a guess: no place near, no line. */
function nearLine({ lat, lng }: VenueRef): string {
  const place = Number.isFinite(lat) && Number.isFinite(lng) ? ukPlaceNear(lat, lng) : null;
  return place ? `Near ${place.name}` : "";
}

export async function searchComparisonPubs(query: string, limit: number, scope: "pub-comparison" | "business" = "pub-comparison") {
  const [hits, branches] = await Promise.all([
    searchCuratedVenues(query, limit * 3, scope === "business" ? "all" : scope), loadComparisonAddresses(),
  ]);
  const curated = hits
    .filter(({ id }) => isCurrentPubId(id))
    .map((hit) => ({ ...hit, area: branches.get(hit.id) || hit.area }));
  const national = searchUkNationalPubs(query, limit * 3, undefined, true);
  if (national.status !== "ready" && (scope === "business" || !curated.length)) throw new Error("UK pub search unavailable");
  const seen = new Set(curated.map((hit) => hit.id));
  const lookups = await comparisonPubs(national.hits.map((hit) => hit.id));
  if (scope === "business" && lookups.some((row) => row.status === "unavailable")) throw new Error("Pub search unavailable");
  const extra = lookups.flatMap((lookup) => {
    if (!(scope === "business" ? isBusinessVenue : isComparisonPub)(lookup) || seen.has(lookup.canonicalId)) return [];
    seen.add(lookup.canonicalId);
    return [{ id: lookup.canonicalId, name: lookup.venue.name, area: lookup.address || branches.get(lookup.canonicalId) || lookup.venue.borough || nearLine(lookup.venue) }];
  });
  const name = normaliseUkPlaceQuery(query);
  return [...curated, ...extra].sort((a, b) =>
    Number(normaliseUkPlaceQuery(b.name) === name) - Number(normaliseUkPlaceQuery(a.name) === name)).slice(0, limit);
}

/** How far "nearby" reaches. */
export const COMPARISON_NEARBY_KM = 2;

export async function nearbyComparisonPubs(origin: { id?: string; point: LngLat }, excluded: Set<string>) {
  const [lng, lat] = origin.point;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const city = !origin.id || isNationalBaseVenueId(origin.id) ? enabledCityContainingPoint(lat, lng) : getCity(cityIdFromVenueId(origin.id));
  const index = city ? await readCityVenueIndex(city) : new Map<string, { venue: VenueRef }>();
  const nationalIds = ukNationalPubsNear(origin.point, COMPARISON_NEARBY_KM);
  if (!index || !nationalIds) return null;
  const national = await comparisonPubs(nationalIds);
  if (national.some((lookup) => lookup.status === "unavailable")) return null;
  const candidates: ComparisonLookup[] = [...index.values()].map(({ venue }) => ({
    status: "found", canonicalId: venue.id, venue,
  }));
  return [...candidates, ...national].flatMap((lookup) => {
    if (!isComparisonPub(lookup)) return [];
    const { venue } = lookup;
    if (origin.id && currencyForVenueId(venue.id) !== currencyForVenueId(origin.id)) return [];
    if (excluded.has(venue.id) || !Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return [];
    const distance = haversineKm(origin.point, [venue.lng, venue.lat]);
    if (distance > COMPARISON_NEARBY_KM) return [];
    excluded.add(venue.id);
    return [{ lookup, distance }];
  });
}
