import "server-only";

import { listEnabledCities } from "@/lib/cities";
import { countPourPubs } from "@/lib/landingPourData";
import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

export type HomeCardFigures = {
  /** The landing page's own count of London pubs with a listed pint. */
  londonPubs: number;
  /** Listed drink prices we hold across the UK. An estimate is not one. */
  ukDrinkPrices: number;
  cities: number;
};

/** Null when a price read failed, so the card never prints a short count. */
export async function loadHomeCardFigures(): Promise<HomeCardFigures | null> {
  const [lanes, bundle] = await Promise.all([loadLandingPourLanes(), ukPriceBundleRowsByVenue()]);
  const pints = lanes.find((lane) => lane.id === "beer");
  const londonPubs = pints ? countPourPubs(pints.priceHistogram, Infinity) : 0;
  let ukDrinkPrices = 0;
  for (const [id, rows] of bundle.byVenue) {
    if (!isVerifiedClosedVenue(id)) ukDrinkPrices += authoritativeBundleRows(rows).length;
  }
  if (bundle.status !== "ready" || !londonPubs || !ukDrinkPrices) return null;
  return { londonPubs, ukDrinkPrices, cities: listEnabledCities().length };
}
