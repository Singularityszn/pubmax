import "server-only";

import { listEnabledCities } from "@/lib/cities";
import { countPourPubs } from "@/lib/landingPourData";
import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";

export type HomeCardFigures = {
  /** The landing page's own count of London pubs with a listed pint. */
  londonPubs: number;
  /** Listed drink prices in the published UK collection. */
  ukDrinkPrices: number;
  cities: number;
};

/** Null when a price read failed, so the card never prints a short count. */
export async function loadHomeCardFigures(): Promise<HomeCardFigures | null> {
  const uk = readUkPriceTotals();
  const [lanes, bundle] = await Promise.all([loadLandingPourLanes(), ukPriceBundleRowsByVenue()]);
  const pints = lanes.find((lane) => lane.id === "beer");
  const londonPubs = pints ? countPourPubs(pints.priceHistogram, Infinity) : 0;
  if (bundle.status !== "ready" || !londonPubs || !uk) return null;
  return { londonPubs, ukDrinkPrices: uk.listed, cities: listEnabledCities().length };
}
