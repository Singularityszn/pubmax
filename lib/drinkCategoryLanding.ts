import { listedPourDrinkLabel, type ListedPourObservation } from "@/lib/landingNonBeerEligibility";
import type { MapListedIndex } from "@/lib/nonBeerListedRead";
import {
  publishablePricedRows,
  type PricedLandingCandidate,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { median } from "@/lib/zones";

/**
 * The London pages for a drink that is not a pint. Each ranks the cheapest
 * named serving a pub lists, the same price the map's drink lens shows, and
 * every row prints its serving because a 125ml glass and a 175ml glass share
 * one list.
 *
 * A lane joins this list only when every row it can hold is one comparable
 * drink with a stated serving. Wine is: its eligibility admits a 125, 175 or
 * 250ml glass and nothing else. The cocktail lane still holds liqueurs and
 * sharers, and the alcohol-free lane mixes a spirit measure with a pint, so
 * neither has a page yet.
 */
export const DRINK_CATEGORY_PAGES = [
  { slug: "wine", lane: "wine", label: "Wine", serving: "glass of wine" },
] as const satisfies ReadonlyArray<{ slug: string; lane: keyof MapListedIndex; label: string; serving: string }>;

export type DrinkCategoryPage = (typeof DRINK_CATEGORY_PAGES)[number];

export type DrinkCategoryLanding = {
  page: DrinkCategoryPage;
  totalPricedVenues: number;
  tiedLowest: number;
  medianPence: number | null;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

/** What a page needs to know about a pub. Null leaves the pub off the page. */
export type DrinkCategoryPub = Pick<PricedLandingCandidate, "venueName" | "borough" | "branchAddress" | "latitude" | "longitude">;

export function findDrinkCategoryPage(slug: string): DrinkCategoryPage | null {
  return DRINK_CATEGORY_PAGES.find((page) => page.slug === slug) ?? null;
}

export function buildDrinkCategoryLanding(
  page: DrinkCategoryPage,
  offers: Readonly<Record<string, ListedPourObservation>>,
  pubOf: (venueId: string, offer: ListedPourObservation) => DrinkCategoryPub | null,
): DrinkCategoryLanding | null {
  const candidates = Object.entries(offers).flatMap(([venueId, offer]): PricedLandingCandidate[] => {
    // A row with no serving cannot say what its price buys, so it ranks nowhere.
    const priced = Number.isSafeInteger(offer.pricePence) && offer.pricePence > 0 && /\d/.test(offer.servingSize ?? "");
    const pub = priced ? pubOf(venueId, offer) : null;
    if (!pub) return [];
    return [{
      ...pub,
      venueId,
      pintName: listedPourDrinkLabel(offer),
      priceGbp: offer.pricePence / 100,
      publisher: null,
      observedAt: offer.observedAt,
    }];
  });
  const published = publishablePricedRows("drink-category", candidates);
  if (!published) return null;
  const middle = median(published.ranked.map((row) => Math.round(row.priceGbp * 100)));
  return {
    page,
    totalPricedVenues: published.totalPricedVenues,
    tiedLowest: published.ranked.filter((row) => row.priceGbp === published.rows[0].priceGbp).length,
    medianPence: middle === null ? null : Math.round(middle),
    rows: published.rows,
  };
}
