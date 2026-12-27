import "server-only";

import { isUkBaseId } from "@/lib/ukBasePubs";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { lookupCanonicalVenue, lookupRetiredIndexedVenue, type VenueRef } from "@/lib/venueIndex";

/** A named pub of the national layer, which the city index does not hold. Its record names no borough. */
async function liveBasePub(id: string): Promise<VenueRef | null> {
  if (!isUkBaseId(id)) return null;
  const read = await lookupUkBasePub(id);
  if (read.status !== "ready" || read.pub.unnamed) return null;
  const { pub } = read;
  return { id: pub.id, name: pub.name, borough: "", lat: pub.lat, lng: pub.lng, kind: pub.kind };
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
