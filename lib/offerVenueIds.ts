import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { discardBody } from "@/lib/responseBody";

const LIST_TIMEOUT_MS = 3_000;

let settled: readonly string[] | null | undefined;
let pending: Promise<readonly string[] | null> | undefined;

/** Pubs with a published drink deal, or null when the list cannot be read. Undefined until it settles. */
export const settledOfferVenueIds = () => settled;

// scripts/build_london_map_opening.mjs writes the file. `next dev` has none.
export function readOfferVenueIds(): Promise<readonly string[] | null> {
  return (pending ??= fetch(`/data/offer_venue_ids.json?v=${encodeURIComponent(MAP_DATA_REVISION)}`, {
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) {
        discardBody(response);
        return null;
      }
      const ids: unknown = await response.json();
      return Array.isArray(ids) ? (ids as string[]) : null;
    })
    .catch(() => null)
    .then((ids) => {
      if (!ids) pending = undefined;
      return (settled = ids);
    }));
}
