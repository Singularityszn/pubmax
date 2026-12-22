import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { median } from "@/lib/zones";
import { BEERS } from "@/lib/beers";
import { DRINK_BRANDS, haystackMatchesBrand, type DrinkBrand } from "@/lib/drinkBrands";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource, oldestPintRead } from "@/lib/drinks";
import {
  PRICED_LANDING_PUBLICATION_FLOORS,
  pricedLandingAddress,
  publishablePricedRows,
  type PricedLandingCandidate,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue, VenuePrice } from "@/lib/venues";

export const DRINK_BRAND_LANDING_PUBLICATION_FLOOR =
  PRICED_LANDING_PUBLICATION_FLOORS["drink-brand"];

/**
 * The beers a priced landing may publish. The map lens catalogue comes first,
 * with its own aliases, so no page it already publishes changes a row; then
 * every canonical draught pint lib/beers.ts can name that the lens lacks.
 * `buildDrinkBrandLanding` uses the same catalogue as the map lens. Its
 * publication floor still decides what publishes; the list only decides what
 * may.
 */
export const DRINK_BRAND_LANDING_CATALOG: readonly DrinkBrand[] = [
  ...DRINK_BRANDS.beer,
  ...BEERS.filter((beer) => !DRINK_BRANDS.beer.some((brand) => brand.id === beer.id)),
];

export function findDrinkBrandLandingBrand(slug: string): DrinkBrand | null {
  return DRINK_BRAND_LANDING_CATALOG.find((brand) => brand.id === slug) ?? null;
}

export type DrinkBrandLanding = {
  slug: string;
  brandLabel: string;
  /** The oldest read among the rows the page prints; null when any of them records none. */
  collectedAt: string | null;
  totalPricedVenues: number;
  sample?: { tiedLowest: number; medianPence: number; oldest: string | null; newest: string | null };
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

/** Cheapest first, then a stable tie-break, so a dataset reorder cannot flip the printed row. */
export function comparePriceRows(left: VenuePrice, right: VenuePrice): number {
  return (
    (typeof left.price_gbp === "number" ? left.price_gbp : Number.POSITIVE_INFINITY) -
      (typeof right.price_gbp === "number" ? right.price_gbp : Number.POSITIVE_INFINITY) ||
    left.app_price_id.localeCompare(right.app_price_id) ||
    left.pint_name.localeCompare(right.pint_name)
  );
}

function validMatchingPriceRows(venue: Venue, brand: DrinkBrand): VenuePrice[] {
  return venue.prices.filter(
    (row) =>
      typeof row.pint_name === "string" &&
      typeof row.price_gbp === "number" &&
      Number.isFinite(row.price_gbp) &&
      row.price_gbp > 0 &&
      haystackMatchesBrand(row.pint_name, brand) &&
      isComparablePintServing({ measure: row.measure ?? undefined, cheapestPint: row.pint_name }),
  );
}

/** Select the one exact, cheapest matching beer-brand row owned by a venue. */
export function selectDrinkBrandPriceForVenue(
  venue: Venue,
  brand: DrinkBrand,
): VenuePrice | null {
  return validMatchingPriceRows(venue, brand).sort(comparePriceRows)[0] ?? null;
}

/** One venue's candidate row for a brand, or nothing when it has no such price. */
export function drinkBrandCandidateForVenue(
  venue: Venue,
  brand: DrinkBrand,
): PricedLandingCandidate | null {
  if (!isPublicRankablePub(venue)) return null;
  const selected = selectDrinkBrandPriceForVenue(venue, brand);
  if (!selected || typeof selected.price_gbp !== "number") return null;
  const branchAddress = pricedLandingAddress(venue);
  return {
    venueId: venue.id,
    venueName: venue.name,
    ...(branchAddress ? { branchAddress } : {}),
    borough: venue.primaryBorough,
    pintName: selected.pint_name,
    priceGbp: selected.price_gbp,
    publisher: namedLegacyPintPriceSource(selected),
    observedAt: legacyPintPriceObservedAt(selected),
    latitude: venue.latitude,
    longitude: venue.longitude,
  };
}

export function buildDrinkBrandLanding(
  slug: string,
  venues: readonly Venue[],
): DrinkBrandLanding | null {
  const brand = findDrinkBrandLandingBrand(slug);
  if (!brand) return null;

  const candidates = venues.flatMap((venue) => {
    const candidate = drinkBrandCandidateForVenue(venue, brand);
    return candidate ? [candidate] : [];
  });

  const published = publishablePricedRows("drink-brand", candidates);
  if (!published) return null;
  const tiedLowest = published.ranked.filter((row) => row.priceGbp === published.rows[0].priceGbp).length;
  const middle = median(published.ranked.map((row) => Math.round(row.priceGbp * 100)));
  const dates = published.ranked.map((row) => row.observedAt);
  const oldest = oldestPintRead(dates);
  const newest = oldest ? dates.sort().at(-1) ?? null : null;

  return {
    slug: brand.id,
    brandLabel: brand.label,
    collectedAt: oldestPintRead(published.rows.map((row) => row.observedAt)),
    totalPricedVenues: published.totalPricedVenues,
    ...(middle === null ? {} : { sample: { tiedLowest, medianPence: Math.round(middle), oldest, newest } }),
    rows: published.rows,
  };
}

// The priced venue set is one array per server and day, so its pages are worked out once.
const landingsByVenues = new WeakMap<readonly Venue[], DrinkBrandLanding[]>();

export function listDrinkBrandLandings(venues: readonly Venue[]): readonly DrinkBrandLanding[] {
  const known = landingsByVenues.get(venues);
  if (known) return known;
  const landings = DRINK_BRAND_LANDING_CATALOG.flatMap((brand) => {
    const landing = buildDrinkBrandLanding(brand.id, venues);
    return landing ? [landing] : [];
  });
  landingsByVenues.set(venues, landings);
  return landings;
}
