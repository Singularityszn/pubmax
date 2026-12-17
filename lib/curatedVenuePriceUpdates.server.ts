import "server-only";

import owners from "@/data/uk_prices/curated_listing_owners.json";
import exchange from "@/data/uk_prices/pubexchange_gaps.json";
import east from "@/data/uk_prices/pubwatch_east_of_england_gaps.json";
import london from "@/data/uk_prices/pubwatch_gaps.json";
import northMidlands from "@/data/uk_prices/pubwatch_north_midlands_gaps.json";
import scotland from "@/data/uk_prices/pubwatch_south_scotland_wales_gaps.json";
import southEast from "@/data/uk_prices/pubwatch_south_east_gaps.json";
import southWest from "@/data/uk_prices/pubwatch_south_west_gaps.json";
import wales from "@/data/uk_prices/pubwatch_wales_gaps.json";
import revisits from "@/data/uk_prices/pubwatch_revisits.json";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { drinkSelectionKey } from "@/lib/drinkPriceUpdates";
import { harvestSource, isHarvestableDrinkUpdateUrl } from "@/lib/harvest/sourcePolicy";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { venueMenuForInspector, venueMenuLookupKeys, type VenueMenuVenue } from "@/lib/venueMenu";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import reviewedKeys from "@/public/data/uk_base/curated-reviewed-keys.json";

// The bundle replaces the original OSM id with its curated owner. Keep the
// reviewed joins here so opening one menu never loads the UK map shards.
const watchPacks = [revisits, london, east, northMidlands, scotland, southEast, southWest, wales];
const watchRefs = new Map(Object.entries(owners["pubwatch-uk"]));
const exchangePages = new Map(Object.entries(owners["pubexchange-uk"]));

function reviewedListing(venueId: string, row: UkPriceBundleRow): boolean {
  if (row.venueId !== venueId || row.lane !== "listing-site" || row.standing !== "listed") return false;
  const ref = watchRefs.get(venueId);
  const packs = ref ? watchPacks : [exchange];
  const source = harvestSource(ref ? "pubwatch-uk" : "pubexchange-uk");
  if (!source?.access.allowed || row.publisher !== source.label) return false;
  if (!row.sourceUrl || !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
  const url = new URL(row.sourceUrl);
  if (url.origin !== new URL(source.url).origin || url.search || url.hash) return false;

  // The Pub Exchange also carries other publishers. Only its own dated pints
  // were reviewed here. A URL or publisher match alone cannot establish that.
  return packs.some((pack) => {
    if (pack.sourceId !== source.id || pack.source !== row.publisher ||
        !isValidObservedAt(row.observedAt, Date.parse(pack.readAt))) return false;
    return pack.rows.some((fact) => {
      if (fact.venueId !== (ref ?? venueId) || fact.sourceUrl !== row.sourceUrl ||
          fact.category !== row.category || fact.drinkLabel !== row.drinkLabel ||
          fact.servingSize !== row.servingSize || fact.priceGbp !== row.priceGbp ||
          fact.observedAt !== row.observedAt ||
          listingBundleDrinkFields(fact, fact.category).drinkSubtype !== row.drinkSubtype) return false;
      if (ref) return fact.sourceUrl.endsWith(`--${ref.slice("venue-uk-".length)}`);
      return exchangePages.get(venueId) === url.pathname && fact.category === "beer" && fact.servingSize === "Pint" &&
        "priceSource" in fact && fact.priceSource === exchange.source && !("dateBasis" in fact);
    });
  });
}

export async function curatedVenuePriceUpdatesFor(venue: VenueMenuVenue) {
  const keys = venueMenuLookupKeys(venue);
  const updates = await venuePriceUpdatesFor(keys);
  if (!updates || !keys[0]) return updates;
  const rowKeys: readonly string[] = (reviewedKeys as Record<string, string[]>)[venue.id] ?? [];
  const reviewed = watchRefs.has(venue.id) || exchangePages.has(venue.id);
  if (!rowKeys.length && !reviewed) return updates;
  const bundle = await ukPriceBundleRowsByVenue();
  if (bundle.status === "unavailable") return null;
  const rows = rowKeys.flatMap((id) => bundle.byVenue.get(id) ?? []);
  updates.drink.push(...namedBundleMenuUpdates(rows.filter((row) => row.lane === "drink-price-update").map((row) => ({ ...row, venueId: keys[0]! }))));
  if (!reviewed) return updates;

  const listings = (bundle.byVenue.get(venue.id) ?? []).filter((row) => reviewedListing(venue.id, row));
  if (!listings.length) return updates;
  // Only a newer reviewed listing may replace a legacy Pint Prices quote.
  // The pub's own menu and community reports keep their existing priority.
  const occupied = new Map<string, number>();
  for (const drink of venueMenuForInspector(venue, updates.drink)) {
    const key = drinkSelectionKey(venue.id, drink.name, drink.category, drink.servingSize);
    const time = drink.provenance.source === "Pint Prices" && drink.category === "beer"
      ? observationOrderOf(drink.provenance.observedAt) : Infinity;
    occupied.set(key, Math.max(occupied.get(key) ?? -Infinity, time));
  }
  for (const update of namedBundleMenuUpdates(listings)) {
    const key = drinkSelectionKey(venue.id, update.drinkName, update.category, update.servingSize);
    const prior = occupied.get(key);
    if (prior !== undefined && observationOrderOf(update.observedAt) <= prior) continue;
    occupied.set(key, Infinity);
    updates.drink.push({ ...update, source: { ...update.source, licence: "Published listing price facts" } });
  }
  return updates;
}
