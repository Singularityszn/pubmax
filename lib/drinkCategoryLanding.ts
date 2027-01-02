import { slugifyBorough } from "@/lib/boroughs";
import { listedPourDrinkLabel, type ListedPourObservation } from "@/lib/listedPourObservation";
import type { NamedDrink } from "@/lib/namedDrink";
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
 * neither has a page. One cocktail or coffee that is the same drink on every
 * menu has a page by name instead (`lib/namedDrink.ts`).
 */
export type DrinkCategoryPage = {
  slug: string;
  label: string;
  /** What one of them is called inside a sentence, and the article it takes. */
  serving: string;
  article: "a" | "an";
} & ({ lane: "wine"; named?: never } | { lane?: never; named: NamedDrink });

export const DRINK_CATEGORY_PAGES: readonly DrinkCategoryPage[] = [
  { slug: "wine", lane: "wine", label: "Wine", serving: "glass of wine", article: "a" },
  cocktail("espresso-martini", "Espresso martini", "an", ["espresso martini", "classic espresso martini"]),
  cocktail("pornstar-martini", "Pornstar martini", "a", ["pornstar martini", "porn star martini", "classic pornstar martini"]),
  cocktail("aperol-spritz", "Aperol spritz", "an", ["aperol spritz", "classic aperol spritz"]),
  cocktail("margarita", "Margarita", "a", ["margarita", "classic margarita", "tommy's margarita"]),
  cocktail("negroni", "Negroni", "a", ["negroni", "classic negroni"]),
  cocktail("mojito", "Mojito", "a", ["mojito", "classic mojito"]),
  { slug: "flat-white", label: "Flat white", serving: "flat white", article: "a", named: { category: "coffee", names: ["flat white"] } },
];

function cocktail(slug: string, label: string, article: "a" | "an", names: string[]): DrinkCategoryPage {
  const serving = label.replace(/^(?!Aperol)./, (first) => first.toLowerCase());
  return { slug, label, serving, article, named: { category: "cocktail", names } };
}

export type DrinkCategoryLanding = {
  page: DrinkCategoryPage;
  /** The borough the page covers. Absent on the London page. */
  place?: { slug: string; name: string };
  totalPricedVenues: number;
  tiedLowest: number;
  medianPence: number | null;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

/** What a page needs to know about a pub. Null leaves the pub off the page. */
type DrinkCategoryPub = Pick<PricedLandingCandidate, "venueName" | "borough" | "branchAddress" | "latitude" | "longitude">;

export function findDrinkCategoryPage(slug: string): DrinkCategoryPage | null {
  return DRINK_CATEGORY_PAGES.find((page) => page.slug === slug) ?? null;
}

type Offers = Readonly<Record<string, ListedPourObservation>>;
type PubOf = (venueId: string, offer: ListedPourObservation) => DrinkCategoryPub | null;

function candidatesFrom(page: DrinkCategoryPage, offers: Offers, pubOf: PubOf): PricedLandingCandidate[] {
  return Object.entries(offers).flatMap(([venueId, offer]): PricedLandingCandidate[] => {
    // A glass of wine with no size cannot say what its price buys, so it ranks nowhere. A named drink is its own serving.
    const priced = Number.isSafeInteger(offer.pricePence) && offer.pricePence > 0 && (page.named || /\d/.test(offer.servingSize ?? ""));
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
}

function landingFrom(
  page: DrinkCategoryPage,
  family: "drink-category" | "drink-category-place",
  candidates: PricedLandingCandidate[],
  place?: DrinkCategoryLanding["place"],
): DrinkCategoryLanding | null {
  const published = publishablePricedRows(family, candidates);
  if (!published) return null;
  const middle = median(published.ranked.map((row) => Math.round(row.priceGbp * 100)));
  return {
    page,
    ...(place ? { place } : {}),
    totalPricedVenues: published.totalPricedVenues,
    tiedLowest: published.ranked.filter((row) => row.priceGbp === published.rows[0].priceGbp).length,
    medianPence: middle === null ? null : Math.round(middle),
    rows: published.rows,
  };
}

export function buildDrinkCategoryLanding(page: DrinkCategoryPage, offers: Offers, pubOf: PubOf): DrinkCategoryLanding | null {
  return landingFrom(page, "drink-category", candidatesFrom(page, offers, pubOf));
}

/** One page for each borough over its floor, by slug. None unless the London page publishes. */
export function buildDrinkCategoryBoroughLandings(page: DrinkCategoryPage, offers: Offers, pubOf: PubOf): DrinkCategoryLanding[] {
  const candidates = candidatesFrom(page, offers, pubOf);
  if (!landingFrom(page, "drink-category", candidates)) return [];
  const boroughs = new Map<string, PricedLandingCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate.borough) continue;
    boroughs.set(candidate.borough, [...(boroughs.get(candidate.borough) ?? []), candidate]);
  }
  return [...boroughs.entries()]
    .map(([name, rows]) => landingFrom(page, "drink-category-place", rows, { slug: slugifyBorough(name), name }))
    .filter((landing) => landing !== null)
    .sort((left, right) => left.place!.slug.localeCompare(right.place!.slug));
}

export function drinkCategoryRoute(landing: Pick<DrinkCategoryLanding, "page" | "place">): string {
  return landing.place
    ? `/borough/${encodeURIComponent(landing.place.slug)}/drink/${landing.page.slug}`
    : `/drink/${landing.page.slug}`;
}
