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
 */
export const DRINK_CATEGORY_PAGES = [
  { slug: "wine", lane: "wine", label: "Wine", serving: "glass of wine", plural: "glasses of wine" },
  { slug: "cocktails", lane: "cocktail", label: "Cocktails", serving: "cocktail", plural: "cocktails" },
  { slug: "alcohol-free", lane: "af", label: "Alcohol-free", serving: "alcohol-free drink", plural: "alcohol-free drinks" },
  { slug: "coffee", lane: "coffee", label: "Coffee", serving: "flat white", plural: "flat whites" },
  { slug: "tea", lane: "tea", label: "Tea", serving: "tea for one", plural: "teas" },
] as const satisfies ReadonlyArray<{ slug: string; lane: keyof MapListedIndex; label: string; serving: string; plural: string }>;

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
    const pub = Number.isSafeInteger(offer.pricePence) && offer.pricePence > 0 ? pubOf(venueId, offer) : null;
    if (!pub) return [];
    return [{
      ...pub,
      venueId,
      // "Not stated" is the absence of a serving, not one to print.
      pintName: listedPourDrinkLabel(/^not stated$/i.test(offer.servingSize ?? "") ? { ...offer, servingSize: null } : offer),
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
