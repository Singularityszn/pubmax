import "server-only";

import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { readLoggedPintVenueIds } from "@/lib/loggedPintPresence.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueMenuLookupKeys } from "@/lib/venueMenu";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import rawPriceUpdates from "@/public/data/price_updates/latest.json";
import { parsePriceUpdates } from "@/lib/priceUpdates";
import type { PublicPricePresence } from "@/lib/publicPricePresence";

export async function readPublicPricePresence(venueIds: readonly string[]): Promise<Record<string, PublicPricePresence>> {
  const result = Object.fromEntries(venueIds.map((id) => [id, "unknown" as PublicPricePresence]));
  try {
    // A log at a joined pin counts for its pub. A listed price stays with the id it was published for.
    const [aliases, published] = await Promise.all([loadVenueAliasResolver(), loadVenueAliasResolver({ joined: false })]);
    if (aliases.status !== "ready" || published.status !== "ready") return result;
    if (!venueIds.length) return result;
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
        if (detail.venue.cheapestPrice !== null) {
          result[id] = "present";
          return;
        }
        const menuKeys = [...keys, ...venueMenuLookupKeys(detail.venue)];
        if (parsePriceUpdates(rawPriceUpdates).some((row) => menuKeys.includes(row.venueKey))) {
          result[id] = "present";
          return;
        }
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
