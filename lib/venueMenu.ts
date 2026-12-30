import {
  applyDrinkPriceUpdatesToMenu,
  reviewedDrinkItemId,
  type DrinkPriceUpdate,
} from "@/lib/drinkPriceUpdates";
import { legacyPricesToDrinks, type Drink } from "@/lib/drinks";
import { newestMenuBeerPrices, newestPintRowPrices } from "@/lib/newestBeerPrice";
import { legacyPriceReadOnlyOffBoroughMap } from "@/lib/legacyPriceEvidence.mjs";
import {
  venueCoordsGroupingKey,
  venueGroupingKey,
  type Venue,
} from "@/lib/venues";

// The seam between the venue sheet (VenueInspector) and the all-drinks menu
// (lib/drinks.ts). Venue.prices (VenuePrice[]) structurally satisfies
// LegacyPintPrice[] — app_price_id, pint_name, price_gbp all line up — so no
// mapping is needed here, just composition.
//
// The observed drink-price updates (public/data/drink_price_updates/latest.json,
// ~2 MB) are NOT imported here: a static import bundled the whole file into the
// map's client JS. GET /api/venue/[id] scopes them to one pub
// (lib/priceUpdates.server.ts) and the Drinks tab passes that venue's own rows
// in (lib/venuePriceUpdates.ts); the menu renders app-dataset rows until
// the detail lands.

function applyDrinkUpdatesForKeys(
  base: Drink[],
  keys: string[],
  updates: DrinkPriceUpdate[],
): Drink[] {
  const canonical = keys[0];
  if (canonical === undefined) return base;
  const keySet = new Set(keys);
  const scoped = updates.filter((u) => keySet.has(u.venueKey));
  if (scoped.length === 0) return base;
  // Legacy alias observations retain their established canonical rating refs.
  // An explicit ID stays bound to the original validated source row.
  const menuUpdates = scoped.map((u) =>
    u.venueKey === canonical || u.itemId !== undefined ? u : { ...u, venueKey: canonical },
  );
  return applyDrinkPriceUpdatesToMenu(canonical, base, menuUpdates, keys);
}

export function venueMenuForInspector(
  venue: VenueMenuVenue,
  updates: DrinkPriceUpdate[] = [],
): Drink[] {
  // The dataset rows pick their one row per beer by the map pin's rule first:
  // a menu drink no longer knows which row the pub's own page showed.
  const menuRows = venue.prices.filter((row) => !legacyPriceReadOnlyOffBoroughMap(row));
  const base = legacyPricesToDrinks(newestPintRowPrices(menuRows));
  const menu = newestMenuBeerPrices(applyDrinkUpdatesForKeys(base, venueMenuLookupKeys(venue), updates));
  return venue.id === "venue-mcr-1i5dod4" ? withEarlierCanScores(venue.id, menu) : menu;
}

// The Bishop Blaize listed the same three flavours without the can measure.
// Keep those scores readable without transferring them to the measured item.
const earlierCans = new Set([
  "BuzzBallz Berry cherry limeade", "BuzzBallz Strawberry 'Rita", "BuzzBallz Lime 'rita",
]);

function withEarlierCanScores(venueKey: string, menu: Drink[]): Drink[] {
  const active = new Set(menu.map((drink) => drink.id));
  return menu.map((drink) => {
    const { name, category, servingSize, provenance } = drink;
    if (category !== "cocktail" || !earlierCans.has(name) || servingSize !== "200ml can" ||
        provenance.lane !== "drink-price-update" || drink.previousRatings) return drink;
    const branchReceipt = provenance.sourceUrl === "https://pintchecker.co.uk/venue/1473" ||
      provenance.sourceUrl === "https://chneau.github.io/spooners/?venue=1473";
    if (!branchReceipt || drink.id !== reviewedDrinkItemId({ venueKey, drinkName: name, category, servingSize })) return drink;
    const id = reviewedDrinkItemId({ venueKey, drinkName: name, category, servingSize: "Not stated" });
    return active.has(id) ? drink : { ...drink, previousRatings: [{ id, name }] };
  });
}

export type VenueMenuVenue = Pick<Venue, "id" | "prices"> &
  Partial<
    Pick<
      Venue,
      | "name"
      | "sourceName"
      | "address"
      | "latitude"
      | "longitude"
      | "kind"
      | "cheapestPrice"
      | "anchorLabel"
      | "anchorCourse"
      | "anchorObservedAt"
      | "anchorSourceUrl"
    >
  >;

/**
 * Keys a drink/food price update may target for this venue:
 *   1. venueGroupingKey(prices[0]) when pint rows exist (London canonical)
 *   2. name|address|lat|lng from venue fields (city OSM pubs with empty prices)
 *   3. venue.id (city-prefixed ids like venue-mcr-…) as a last-resort alias
 * Shared by the drink menu seam above and the food layer (lib/venueFoodMenu.ts).
 */
export function venueMenuLookupKeys(venue: VenueMenuVenue): string[] {
  const keys: string[] = [];
  const firstPrice = venue.prices[0];
  if (firstPrice) {
    keys.push(venueGroupingKey(firstPrice));
  }
  // An update is keyed by the name the dataset files, so the operator-suffixed
  // spelling (lib/venueDisplay.ts) is the one the key is built from.
  const keyName = venue.sourceName ?? venue.name;
  if (
    typeof keyName === "string" &&
    keyName.trim() &&
    typeof venue.latitude === "number" &&
    typeof venue.longitude === "number" &&
    Number.isFinite(venue.latitude) &&
    Number.isFinite(venue.longitude)
  ) {
    const coordsKey = venueCoordsGroupingKey(
      keyName,
      venue.address ?? "",
      venue.latitude,
      venue.longitude,
    );
    if (!keys.includes(coordsKey)) keys.push(coordsKey);
  }
  if (venue.id && !keys.includes(venue.id)) keys.push(venue.id);
  return keys;
}
