import "server-only";

import {
  buildDrinkBrandPlaceLanding,
  drinkBrandPlaceRoute,
  listDrinkBrandPlaceLandings,
  type DrinkBrandPlaceKind,
  type DrinkBrandPlaceLanding,
} from "@/lib/drinkBrandPlaceLanding";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { pricedLandingJsonLd, type PricedLandingJsonLd } from "@/lib/pricedLanding";

export async function loadDrinkBrandPlaceLandings(kind: DrinkBrandPlaceKind, placeSlug?: string): Promise<DrinkBrandPlaceLanding[]> {
  return listDrinkBrandPlaceLandings(kind, await loadPintPriceLandingVenues(), placeSlug);
}

export async function loadDrinkBrandPlaceLanding(
  kind: DrinkBrandPlaceKind,
  placeSlug: string,
  brandSlug: string,
): Promise<DrinkBrandPlaceLanding | null> {
  return buildDrinkBrandPlaceLanding(kind, placeSlug, brandSlug, await loadPintPriceLandingVenues());
}

export function drinkBrandPlaceJsonLd(
  landing: DrinkBrandPlaceLanding,
  faq: ReadonlyArray<{ question: string; answer: string }>,
): PricedLandingJsonLd {
  const placePath = `/${landing.kind === "borough" ? "borough" : "stations"}/${encodeURIComponent(landing.placeSlug)}`;
  return pricedLandingJsonLd({
    breadcrumb: [
      { name: "Map", path: "/map" },
      { name: landing.areaName, path: placePath },
      { name: `${landing.brandLabel} ${landing.placePhrase}`, path: drinkBrandPlaceRoute(landing) },
    ],
    listName: `Cheapest ${landing.brandLabel} pints ${landing.placePhrase}`,
    rows: landing.rows,
    faq,
  });
}
