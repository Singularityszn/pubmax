// Observed soft-drink (and any drink) subtype prices: classify labels and
// never invent a figure the data cannot back.
//
// Pure + browser-safe. Community rows stay category-wide; only menu text,
// attributed drink-price updates and listed site-harvest rows in the UK price
// bundle can name a subtype. A bundle estimate never can.

import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import {
  drinkSubtypeFromText,
  drinkSubtypeMembers,
  findSubtype,
  type DrinkSubtype,
} from "@/lib/drinkSubtypes";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/drinks";
import type { PricedLandingPublisher } from "@/lib/pricedLanding";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueGroupingKey, type Venue, type VenuePrice } from "@/lib/venues";

export type ObservedSubtypePrice = {
  drinkLabel: string;
  priceGbp: number;
  /** ISO-8601 observation day or instant from the lane that produced the row, empty when it states no read. */
  observedAt: string;
  publisher: PricedLandingPublisher | null;
  /** Which lane carried this row, for tests and debugging only. */
  lane: "venue-price" | "drink-price-update" | "site-harvest";
};

export function drinkLabelMatchesSubtype(
  drinkLabel: string,
  subtype: DrinkSubtype,
): boolean {
  const hit = drinkSubtypeFromText(drinkLabel, subtype.category);
  return hit?.id === subtype.id;
}

function publisherFromDrinkUpdate(update: DrinkPriceUpdate): PricedLandingPublisher {
  return {
    label: update.source.label,
    url: update.source.url,
  };
}

function observedFromVenuePrice(
  price: VenuePrice,
  subtype: DrinkSubtype,
): ObservedSubtypePrice | null {
  if (typeof price.price_gbp !== "number" || !Number.isFinite(price.price_gbp) || price.price_gbp <= 0) {
    return null;
  }
  if (!drinkLabelMatchesSubtype(price.pint_name, subtype)) return null;
  return {
    drinkLabel: price.pint_name,
    priceGbp: price.price_gbp,
    observedAt: legacyPintPriceObservedAt(price) ?? "",
    publisher: namedLegacyPintPriceSource(price),
    lane: "venue-price",
  };
}

function observedFromDrinkUpdate(
  update: DrinkPriceUpdate,
  subtype: DrinkSubtype,
): ObservedSubtypePrice | null {
  if (update.category !== subtype.category) return null;
  if (!drinkLabelMatchesSubtype(update.drinkName, subtype)) return null;
  if (!Number.isFinite(update.priceGbp) || update.priceGbp <= 0) return null;
  return {
    drinkLabel: update.drinkName,
    priceGbp: update.priceGbp,
    observedAt: update.observedAt,
    publisher: publisherFromDrinkUpdate(update),
    lane: "drink-price-update",
  };
}

// Only the site-harvest lane is read here: the bundle's drink-price-update rows
// are the same observations `drinkUpdates` already carries, and an estimate is
// a model, never a price somebody published.
function observedFromBundleRow(
  row: UkPriceBundleRow,
  subtype: DrinkSubtype,
): ObservedSubtypePrice | null {
  if (row.lane !== "site-harvest" || row.category !== subtype.category) return null;
  if (!row.drinkLabel || !row.sourceUrl) return null;
  if (!drinkLabelMatchesSubtype(row.drinkLabel, subtype)) return null;
  if (!Number.isFinite(row.priceGbp) || row.priceGbp <= 0) return null;
  const label = row.publisher ?? bundleSourceHost(row.sourceUrl);
  if (!label) return null;
  return {
    drinkLabel: row.drinkLabel,
    priceGbp: row.priceGbp,
    observedAt: row.observedAt,
    publisher: { label, url: row.sourceUrl },
    lane: "site-harvest",
  };
}

function bundleSourceHost(sourceUrl: string): string | null {
  try {
    return new URL(sourceUrl).hostname || null;
  } catch {
    return null;
  }
}

function venueDrinkUpdateKey(venue: Venue): string | null {
  const lead = venue.prices[0];
  if (!lead) return null;
  return venueGroupingKey(lead);
}

export function observedSubtypePricesForVenue(
  venue: Venue,
  subtypeId: string,
  drinkUpdates: readonly DrinkPriceUpdate[] = [],
  bundleRows: readonly UkPriceBundleRow[] = [],
): Array<{ observed: ObservedSubtypePrice; servingSize: unknown }> {
  const subtype = findSubtype(subtypeId);
  if (!subtype) return [];
  const members = drinkSubtypeMembers(subtype);
  const candidates: Array<{ observed: ObservedSubtypePrice; servingSize: unknown }> = [];
  for (const price of venue.prices) {
    for (const member of members) {
      const hit = observedFromVenuePrice(price, member);
      if (hit) candidates.push({ observed: hit, servingSize: price.measure });
    }
  }
  const venueKey = venueDrinkUpdateKey(venue);
  if (venueKey) {
    for (const update of drinkUpdates) {
      if (update.venueKey !== venueKey) continue;
      for (const member of members) {
        const hit = observedFromDrinkUpdate(update, member);
        if (hit) candidates.push({ observed: hit, servingSize: update.servingSize });
      }
    }
  }
  for (const row of authoritativeBundleRows(bundleRows)) {
    for (const member of members) {
      const hit = observedFromBundleRow(row, member);
      if (hit) candidates.push({ observed: hit, servingSize: row.servingSize });
    }
  }
  return candidates;
}
