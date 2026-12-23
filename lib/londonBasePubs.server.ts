import "server-only";

import boundaries from "@/data/london_boroughs_simplified.json";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { NEAR_NAME_OWNER_RADIUS_M } from "@/lib/outerLondonOwnership.mjs";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

type Point = { lat: number; lng: number };

export function londonBoroughAt(lat: number, lng: number) {
  return pointInCityBounds(lat, lng, CITIES.london)
    ? boroughNameForPoint(lat, lng, boundaries as BoroughBoundaryCollection) : null;
}

export function londonBasePubs(): Promise<UkBasePub[]> {
  const { latMin: south, latMax: north, lonMin: west, lonMax: east } = CITIES.london.bounds;
  return ukBasePubsInBounds({ south, north, west, east });
}

/** A second ID can be the same premises under an older name, so names do not decide this. */
export function samePremises(a: Point, b: Point): boolean {
  return Math.abs(a.lat - b.lat) < 0.001 &&
    haversineKm([a.lng, a.lat], [b.lng, b.lat]) * 1000 <= NEAR_NAME_OWNER_RADIUS_M;
}

/** The London pubs on the map that our curated list does not hold, each with its borough. */
export async function londonPubsBeyond(
  curated: readonly Point[],
  wanted: (id: string) => boolean,
): Promise<(Point & { id: string; name: string; borough: string })[]> {
  return (await londonBasePubs()).flatMap((pub) => {
    const { id, name, lat, lng } = pub;
    if (!wanted(id) || pub.unnamed || pub.curatedVenueId || canonicalBundledVenueId(id) !== id || !isPublicRankablePub(pub)) return [];
    const borough = londonBoroughAt(lat, lng);
    return borough && !curated.some((venue) => samePremises(venue, pub)) ? [{ id, name, lat, lng, borough }] : [];
  });
}
