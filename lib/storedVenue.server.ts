import "server-only";

import { isUkBaseId } from "@/lib/ukBasePubs";
import { lookupUkBasePub, lookupUkBasePubs, type UkBasePubLookupResult } from "@/lib/ukBaseIndex";
import { lookupCanonicalVenue, lookupRetiredIndexedVenue, type VenueRef } from "@/lib/venueIndex";

/** A named pub of the national layer, which the city index does not hold. Its record names no borough. */
function namedBasePub(read: UkBasePubLookupResult | undefined): VenueRef | null {
  if (read?.status !== "ready" || read.pub.unnamed) return null;
  const { pub } = read;
  return { id: pub.id, name: pub.name, borough: "", lat: pub.lat, lng: pub.lng, kind: pub.kind };
}

async function liveBasePub(id: string): Promise<VenueRef | null> {
  return isUkBaseId(id) ? namedBasePub(await lookupUkBasePub(id)) : null;
}

/**
 * The named national pubs among `ids`, for a reader that prints many names:
 * one read of the pack manifest for the whole list. Each id must already be
 * the one its venue carries now, and the city index must not hold it.
 */
export async function liveBasePubsForDisplay(ids: readonly string[]): Promise<Map<string, VenueRef>> {
  const reads = await lookupUkBasePubs(ids.filter(isUkBaseId));
  const named = new Map<string, VenueRef>();
  reads.forEach((read, id) => {
    const venue = namedBasePub(read);
    if (venue) named.set(id, venue);
  });
  return named;
}

/**
 * The venue a stored reference NAMES on a page: `resolveStoredVenue`, plus a
 * live pub of the national layer. For a reader that prints the name only. A
 * price or a recognition decision stays on `resolveStoredVenue`, because a
 * national pub's name alone is no evidence of the pub. It lives outside
 * `lib/venueIndex.ts` so that only its readers ship the national pack.
 */
export async function resolveStoredVenueForDisplay(id: string): Promise<VenueRef | null> {
  if (!id) return null;
  // A national id asks its own pack first, so it needs no city index.
  const direct = await liveBasePub(id);
  if (direct) return direct;
  const lookup = await lookupCanonicalVenue(id);
  if (lookup.status === "found") return lookup.venue;
  const moved = lookup.canonicalId === id ? null : await liveBasePub(lookup.canonicalId);
  if (moved) return moved;
  if (lookup.status !== "unknown") return null;
  return (await lookupRetiredIndexedVenue(lookup.canonicalId))?.venue ?? null;
}
