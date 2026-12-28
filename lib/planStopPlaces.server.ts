import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId, usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { loadShippedVenuePack } from "@/lib/concierge/venues.server";
import { cultureWaypointPois } from "@/lib/cultureCrawl.server";
import { OPEN_PLAN_PLACE_PREFIX } from "@/lib/openSocialCrew";
import { readVenueDetailBase } from "@/lib/venueDetailArtifact.server";
import { proxiedVenueImageUrl } from "@/lib/venueImages";
import { getPricedVenues, peekPricedVenues } from "@/lib/venuePriceIndex";
import type { SlimVenue } from "@/lib/venuesSlim";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";

type PlanStopPlace = { point: [number, number] | null; photo: string | null };

// Cache only the photo, never the decision that the pub is still open.
const detailPhotos = new WeakMap<SlimVenue, Promise<string | null>>();

function detailPhoto(row: SlimVenue, digest: string): Promise<string | null> {
  const hit = detailPhotos.get(row);
  if (hit) return hit;
  const read = readVenueDetailBase(row.id, row).catch(() => null).then((detail) => {
    if (detail?.priceDatasetDigest === digest) return proxiedVenueImageUrl(detail.venue.imageUrl);
    detailPhotos.delete(row);
    return null;
  });
  detailPhotos.set(row, read);
  return read;
}

async function listedPhotos(ids: string[], rows: ReadonlyMap<string, SlimVenue>, digest?: string) {
  if (!ids.length) return new Map<string, string>();
  const cached = peekPricedVenues();
  if (!cached && digest) {
    const found = await Promise.all(ids.map(async (id) => {
      const row = rows.get(id);
      return [id, row ? await detailPhoto(row, digest) : null] as const;
    }));
    if (found.every(([, url]) => url !== null)) return new Map(found);
  }

  // Missing or mismatched details can still have a photo in the original rows.
  const result = new Map<string, string>();
  const wanted = new Set(ids);
  for (const { id, imageUrl } of cached ?? await getPricedVenues().catch(() => [])) {
    if (wanted.has(id)) result.set(id, proxiedVenueImageUrl(imageUrl));
  }
  return result;
}

/** Where the shipped listings place each stop, and the photo they hold of it. */
export async function planStopPlaces(venueIds: readonly string[]): Promise<ReadonlyMap<string, PlanStopPlace>> {
  if (venueIds.length === 0) return new Map();
  const pubs = venueIds.filter((id) => !id.startsWith(OPEN_PLAN_PLACE_PREFIX));
  const canonical = new Set(pubs.map(canonicalBundledVenueId).filter((id) => !isNationalBaseVenueId(id)));
  const cities = new Set([...canonical].map((id) => cityIdFromVenueId(id) ?? DEFAULT_CITY_ID));
  const rows = new Map<string, SlimVenue>();
  let digest: string | undefined;
  await Promise.all([...cities].map(async (city) => {
    const pack = await loadShippedVenuePack(city);
    if (city === DEFAULT_CITY_ID) digest = pack.priceDatasetDigest;
    // A pub that closed after the night keeps its point on the route.
    for (const row of pack.rows as SlimVenue[]) {
      if (row && canonical.has(row.id)) rows.set(row.id, row);
    }
  }));
  const photoIds = [...canonical].filter((id) =>
    id.startsWith("venue-") && usesLondonPriceIndex(id) && !isVerifiedClosedCuratedVenue(id));
  const images = await listedPhotos(photoIds, rows, digest);
  return new Map(venueIds.map((id): [string, PlanStopPlace] => {
    if (id.startsWith(OPEN_PLAN_PLACE_PREFIX)) {
      const poi = cultureWaypointPois(DEFAULT_CITY_ID).find((entry) => `${OPEN_PLAN_PLACE_PREFIX}${entry.id}` === id);
      return [id, { point: poi?.coordinates ?? null, photo: null }];
    }
    const venueId = canonicalBundledVenueId(id);
    const row = rows.get(venueId);
    const point: PlanStopPlace["point"] = row && Number.isFinite(row.lng) && Number.isFinite(row.lat)
      ? [row.lng, row.lat] : null;
    return [id, { point, photo: images.get(venueId) || null }];
  }));
}
