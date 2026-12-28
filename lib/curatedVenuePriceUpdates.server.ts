import "server-only";

import { drinkSelectionKey } from "@/lib/drinkPriceUpdates";
import { GUINNDEX_PUBLISHER } from "@/lib/harvest/guinndex";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { reviewedListingsFor } from "@/lib/reviewedListings.server";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { venueMenuForInspector, venueMenuLookupKeys, type VenueMenuVenue } from "@/lib/venueMenu";
import { combineVenueMenuUpdates, currentBranchServings } from "@/lib/menuPriceColumns";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import reviewedKeys from "@/public/data/uk_base/curated-reviewed-keys.json";

export async function curatedVenuePriceUpdatesFor(venue: VenueMenuVenue) {
  const keys = venueMenuLookupKeys(venue);
  const updates = await venuePriceUpdatesFor(keys);
  if (!updates || !keys[0]) return updates;
  const rowKeys: readonly string[] = (reviewedKeys as Record<string, string[]>)[venue.id] ?? [];
  const reviewed = await reviewedListingsFor(venue.id);
  if (!rowKeys.length && !reviewed) return updates;
  const bundle = await ukPriceBundleRowsByVenue();
  if (bundle.status === "unavailable") return null;
  const rows = rowKeys.flatMap((id) => bundle.byVenue.get(id) ?? []);
  const related = namedBundleMenuUpdates(rows
    .filter((row) => row.lane === "drink-price-update")
    .map((row) => ({ ...row, venueId: keys[0]! })));
  if (related.length) updates.drink = combineVenueMenuUpdates(updates.drink.concat(related));
  if (!reviewed) return updates;

  const held = bundle.byVenue.get(venue.id) ?? [];
  const listings = reviewed.rows.map((at) => held[at]!);
  if (!listings.length) return updates;
  const menu = venueDisplayMenuUpdates(listings);
  const latest = new Set(currentBranchServings([...updates.drink, ...menu]));
  updates.drink = updates.drink.filter(row => latest.has(row));
  // After reconciling tap boards, only a newer listing can replace legacy
  // Pint Prices. Direct operator menus and community reports keep priority.
  const occupied = new Map<string, number>();
  for (const drink of venueMenuForInspector(venue, updates.drink)) {
    const key = drinkSelectionKey(venue.id, drink.name, drink.category, drink.servingSize);
    const time = drink.provenance.source === "Pint Prices" && drink.category === "beer"
      ? observationOrderOf(drink.provenance.observedAt) : Infinity;
    occupied.set(key, Math.max(occupied.get(key) ?? -Infinity, time));
  }
  for (const update of menu) {
    if (!latest.has(update)) continue;
    const key = drinkSelectionKey(venue.id, update.drinkName, update.category, update.servingSize);
    const prior = occupied.get(key);
    // A page read does not establish a newer observation than an existing quote.
    if (prior !== undefined && update.source.label === "Pint Prices") continue;
    if (prior !== undefined && update.source.label === GUINNDEX_PUBLISHER && reviewed.guinnessReadOnly) continue;
    if (prior !== undefined && observationOrderOf(update.observedAt) <= prior) continue;
    occupied.set(key, Infinity);
    updates.drink.push({ ...update, source: { ...update.source, licence: "Published listing price facts" } });
  }
  return updates;
}
