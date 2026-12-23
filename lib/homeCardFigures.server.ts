import "server-only";

import { readUkPriceTotals } from "@/lib/buildPack.server";
import { listEnabledCities } from "@/lib/cities";
import { countPourPubs } from "@/lib/landingPourData";
import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { countUkPrices } from "@/lib/ukPriceTotals.server";

export type HomeCardFigures = {
  /** The landing page's own count of London pubs with a listed pint. */
  londonPubs: number;
  /** The two totals in lib/ukPriceTotals.server.ts, added up. */
  ukDrinkPrices: number;
  cities: number;
};

/** Null when a price read failed, so the card never prints a short count. */
export async function loadHomeCardFigures(): Promise<HomeCardFigures | null> {
  const [lanes, bundle, uk] = await Promise.all([
    loadLandingPourLanes(), ukPriceBundleRowsByVenue(), readUkPriceTotals() ?? countUkPrices().catch(() => null),
  ]);
  const pints = lanes.find((lane) => lane.id === "beer");
  const londonPubs = pints ? countPourPubs(pints.priceHistogram, Infinity) : 0;
  if (bundle.status !== "ready" || !londonPubs || !uk) return null;
  return { londonPubs, ukDrinkPrices: uk.pints + uk.otherDrinks, cities: listEnabledCities().length };
}
