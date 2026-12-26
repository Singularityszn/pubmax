import "server-only";

import { BEERS, type Beer } from "@/lib/beers";
import type { CityId } from "@/lib/cities";
import type { VenueRequirement } from "@/lib/concierge/requirements";
import { haystackMatchesSubtypeBrand } from "@/lib/drinkSubtypes";
import { listedBeerPints } from "@/lib/listedBeerPrices.server";
import { buildPriceEvidence, type PlanPriceEvidence } from "@/lib/planRouteEvidence";

export type PlanBeer = { beer: Beer; prices: Map<string, PlanPriceEvidence> };

export const CHOOSE_ONE_BEER = "Choose one beer to compare across all the pubs in your plan.";

export function mixedPlanBeers(requirements: readonly VenueRequirement[]): boolean {
  const drinks = requirements.filter((item) => item.kind === "drink" && !item.excluded);
  return drinks.some((item) => {
    if (item.kind !== "drink" || item.match.by !== "brand") return false;
    const { brand, nonAlcoholic } = item.match;
    if (!BEERS.some((beer) => beer.id === brand.id)) return false;
    return drinks.length > 1 || requirements.some((other) => other.excluded && other.kind === "drink"
      && other.match.by === "subtype" && !!other.match.nonAlcoholic === !!nonAlcoholic
      && haystackMatchesSubtypeBrand(brand.label, other.match.subtype));
  });
}

/** A price for a specific pint must come from the same menu reading as the map. */
export async function planBeerPrices(
  requirements: readonly VenueRequirement[],
  cityId: CityId,
  now = Date.now(),
  restored?: Beer,
): Promise<PlanBeer | null> {
  const drinks = requirements.filter((item) => item.kind === "drink" && !item.excluded);
  if (restored && !requirements.some((item) => item.kind === "drink")) {
    return { beer: restored, prices: await planBeerEvidence(restored, cityId, now) };
  }
  const drink = drinks[0];
  if (drinks.length !== 1 || drink?.kind !== "drink") return null;
  const { match } = drink;
  if (match.by !== "brand" || match.nonAlcoholic) return null;
  const beer = BEERS.find(({ id }) => id === match.brand.id);
  return beer ? { beer, prices: await planBeerEvidence(beer, cityId, now) } : null;
}

export async function planBeerEvidence(beer: Beer, cityId: CityId, now = Date.now()) {
  const prices = new Map<string, PlanPriceEvidence>();
  if (cityId === "london") {
    for (const [venueId, pint] of await listedBeerPints(beer.id) ?? []) {
      const price = buildPriceEvidence({
        pence: Math.round(pint.priceGbp * 100),
        label: pint.publisher?.label,
        url: pint.publisher?.url,
        observedAt: pint.observedAt,
        now,
      });
      if (price.pence !== null && price.source) prices.set(venueId, price);
    }
  }
  return prices;
}

export function allowUnpricedPlanBeer(cityId: CityId, pintCap: number | null, routeBudgetPence: number | null | undefined): boolean {
  return cityId !== "london" && pintCap === null && routeBudgetPence == null;
}
