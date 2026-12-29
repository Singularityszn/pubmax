import "server-only";

import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { readLoggedPintVenueIds } from "@/lib/loggedPintPresence.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { lookupVenueDetail, type FoundVenueDetail } from "@/lib/venueDetailIndex";
import type { Venue } from "@/lib/venues";
import { venueMenuLookupKeys } from "@/lib/venueMenu";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import type { PublicPricePresence } from "@/lib/publicPricePresence";

function detailHasPrice(venue: Venue): boolean {
  return venue.cheapestPrice !== null;
}

export async function readPublicPricePresence(
  request: readonly string[] | FoundVenueDetail,
): Promise<Record<string, PublicPricePresence>> {
  const venueIds = "venue" in request ? [request.venue.id] : request;
  const result = Object.fromEntries(venueIds.map((id) => [id, "unknown" as PublicPricePresence]));
  try {
    // A log at a joined pin counts for its pub. A listed price stays with the id it was published for.
    const [aliases, published] = await Promise.all([loadVenueAliasResolver(), loadVenueAliasResolver({ joined: false })]);
    if (aliases.status !== "ready" || published.status !== "ready") return result;
    if (!venueIds.length) return result;
    // The Ledger already read this detail. A price proves presence, but a blank cannot prove absence.
    if ("venue" in request && detailHasPrice(request.venue)) return { [request.venue.id]: "present" };
    const [logged, bundle] = await Promise.allSettled([
      readLoggedPintVenueIds(venueIds),
      ukPriceBundleRowsByVenue(),
    ]);
    await Promise.all(venueIds.map(async (id) => {
      const keys = published.storedIds(id);
      if ((logged.status === "fulfilled" && logged.value.has(aliases.canonical(id)))
        || keys.some((key) => bundle.status === "fulfilled" && bundle.value.byVenue.get(key)?.some((row) => isRecordedPintPrice(row)))) {
        result[id] = "present";
        return;
      }
      try {
        const detail = await lookupVenueDetail(published.canonical(id));
        if (detail.status !== "found" && detail.status !== "retired") return;
        if (detailHasPrice(detail.venue)) {
          result[id] = "present";
          return;
        }
        const menuKeys = [...keys, ...venueMenuLookupKeys(detail.venue)];
        const updates = await venuePriceUpdatesFor(menuKeys);
        if (updates?.drink.some((row) => row.lane !== "demo" && isRecordedPintPrice({ ...row, drinkLabel: row.drinkName }))) {
          result[id] = "present";
          return;
        }
        if (logged.status === "fulfilled" && updates !== null
          && bundle.status === "fulfilled" && bundle.value.status !== "unavailable") result[id] = "absent";
      } catch {
        // An unread source leaves this pub unknown.
      }
    }));
  } catch {
    return result;
  }
  return result;
}
