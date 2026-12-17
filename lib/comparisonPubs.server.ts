import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { enabledCityContainingPoint, getCity } from "@/lib/cities";
import { searchCuratedVenues } from "@/lib/curatedVenueSearch.server";
import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { haversineKm } from "@/lib/haversine";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { searchUkNationalPubs, ukNationalPubsNear } from "@/lib/ukNationalPubSearch.server";
import { lookupCanonicalVenue, readCityVenueIndex, type VenueRef } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { LngLat } from "@/lib/walkRoute";

export type ComparisonLookup =
  | { status: "found"; canonicalId: string; venue: VenueRef; address?: string }
  | { status: "unknown" | "unavailable"; canonicalId: string };

export function comparisonMapHref({ id, lat, lng }: VenueRef) {
  const href = venueMapUrl(id);
  return isNationalBaseVenueId(id) ? `${href}&at=${formatSelectionHint(lat, lng)}` : href;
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
  return Promise.all(canonical.map(async (id): Promise<ComparisonLookup> => {
    if (!isNationalBaseVenueId(id)) return lookupComparisonVenue(id);
    const found = base?.get(id);
    if (found?.status !== "ready") {
      return { status: found?.status === "unavailable" ? "unavailable" : "unknown", canonicalId: id };
    }
    const pub = found.pub;
    if (pub.curatedVenueId) return lookupComparisonVenue(pub.curatedVenueId);
    if (pub.unnamed) return { status: "unknown", canonicalId: pub.id };
    return { status: "found", canonicalId: pub.id, address: pub.address,
      venue: { id: pub.id, name: pub.name, lat: pub.lat, lng: pub.lng, kind: pub.kind, borough: "" } };
  }));
}

export async function searchComparisonPubs(query: string, limit: number) {
  const curated = await searchCuratedVenues(query, limit, "pub-comparison");
  const national = searchUkNationalPubs(query, limit * 3, undefined, true);
  if (national.status !== "ready" && !curated.length) throw new Error("UK pub search unavailable");
  const seen = new Set(curated.map((hit) => hit.id));
  const lookups = await comparisonPubs(national.hits.map((hit) => hit.id));
  const extra = lookups.flatMap((lookup) => {
    if (lookup.status !== "found" || seen.has(lookup.canonicalId) || lookup.venue.retired || !isPublicRankablePub(lookup.venue)) return [];
    seen.add(lookup.canonicalId);
    return [{ id: lookup.canonicalId, name: lookup.venue.name, area: lookup.address || lookup.venue.borough }];
  });
  const name = normaliseUkPlaceQuery(query);
  return [...curated, ...extra].sort((a, b) =>
    Number(normaliseUkPlaceQuery(b.name) === name) - Number(normaliseUkPlaceQuery(a.name) === name)).slice(0, limit);
}

const RADIUS_KM = 2;

export async function nearbyComparisonPubs(origin: { id: string; point: LngLat }, excluded: Set<string>) {
  const [lng, lat] = origin.point;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const city = isNationalBaseVenueId(origin.id) ? enabledCityContainingPoint(lat, lng) : getCity(cityIdFromVenueId(origin.id));
  const index = city ? await readCityVenueIndex(city) : new Map<string, { venue: VenueRef }>();
  const nationalIds = ukNationalPubsNear(origin.point, RADIUS_KM);
  if (!index || !nationalIds) return null;
  const national = await comparisonPubs(nationalIds);
  if (national.some((lookup) => lookup.status === "unavailable")) return null;
  const candidates: ComparisonLookup[] = [...index.values()].map(({ venue }) => ({
    status: "found", canonicalId: venue.id, venue,
  }));
  return [...candidates, ...national].flatMap((lookup) => {
    if (lookup.status !== "found") return [];
    const { venue } = lookup;
    if (excluded.has(venue.id) || isVerifiedClosedVenue(venue.id) || venue.retired || !isPublicRankablePub(venue)
      || !Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return [];
    const distance = haversineKm(origin.point, [venue.lng, venue.lat]);
    if (distance > RADIUS_KM) return [];
    excluded.add(venue.id);
    return [{ lookup, distance }];
  });
}
