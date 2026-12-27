import "server-only";

import { isUkBaseId } from "@/lib/ukBasePubs";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { lookupCanonicalVenue, lookupRetiredIndexedVenue, type VenueRef } from "@/lib/venueIndex";

/** A pub of the national layer, which the city index does not hold. Its record names no borough. */
async function liveBasePub(id: string): Promise<VenueRef | null> {
  if (!isUkBaseId(id)) return null;
  const read = await lookupUkBasePub(id);
  if (read.status !== "ready") return null;
  const { pub } = read;
  return { id: pub.id, name: pub.name, borough: "", lat: pub.lat, lng: pub.lng, kind: pub.kind };
}

/**
 * The venue a STORED reference names: the live venue its id resolves to, in a
 * city or on the national layer, or the retired pub it names. Only a renderer
 * of stored references (pint drops, crawl stories) opts in here, and prints the
 * retired pub through `storedVenueName`; every other reader uses `resolveVenue`.
 * It lives outside `lib/venueIndex.ts` so that only its readers ship the
 * national pack.
 */
export async function resolveStoredVenue(id: string): Promise<VenueRef | null> {
  if (!id) return null;
  const lookup = await lookupCanonicalVenue(id);
  if (lookup.status === "found") return lookup.venue;
  if (lookup.status !== "unknown") return null;
  return (await liveBasePub(lookup.canonicalId))
    ?? (await lookupRetiredIndexedVenue(lookup.canonicalId))?.venue
    ?? null;
}
