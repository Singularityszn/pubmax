import { useCallback, useMemo, useState } from "react";

import { useSearchedBeerPrices } from "@/components/map/pubmap/useSearchedBeerPrices";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { findBrand } from "@/lib/drinkBrands";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";
import { POUR_FILTERS } from "@/lib/pourBudgetFilter";

export const CIDER_LENS_ID = "cider";
const CIDER_SUBTYPE = POUR_FILTERS.cider.sub;

export type NamedBeerLens = {
  id: string;
  label: string;
  status: CategoryPriceIndexStatus;
  prices: ReadonlyMap<string, MapLensPrice>;
  retry: () => void;
};

/**
 * The prices of the one beer the drink filter names. A pub's usual figure is
 * its cheapest pint of any beer, which is not the price of a Guinness.
 */
export function useNamedBeerLens(brandId: string | null): NamedBeerLens | null {
  const beer = useMemo(() => {
    const hit = brandId ? findBrand(brandId) : null;
    return hit?.category === "beer" ? hit.brand : null;
  }, [brandId]);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const listed = useSearchedBeerPrices(beer?.id ?? null, attempt);
  return useMemo(() => {
    if (!beer) return null;
    const prices = new Map<string, MapLensPrice>();
    if (listed.status === "ready") {
      for (const [venueId, priceGbp] of listed.prices) {
        prices.set(venueId, {
          venueId, priceGbp, category: "beer", categoryLabel: beer.label, drinkLabel: beer.label,
          servingSize: "pint", source: "listed-menu", beerId: beer.id,
        });
      }
    }
    return { id: beer.id, label: beer.label, prices, retry, status: listed.status === "failed" ? "degraded" : listed.status === "ready" ? "ready" : "loading" };
  }, [beer, listed, retry]);
}

/** Cider by the pint, as its own drink: the pub's cheapest beer is not a cider price. */
export function useCiderLens(active: boolean): NamedBeerLens | null {
  const { prices: listed, status, retry } = useNonBeerListedPrices(active ? "beer" : null, "london", CIDER_SUBTYPE);
  return useMemo(() => {
    if (!active) return null;
    const prices = new Map<string, MapLensPrice>();
    for (const [venueId, row] of listed) {
      prices.set(venueId, {
        venueId, priceGbp: row.pricePence / 100, category: "beer", categoryLabel: "Cider", drinkLabel: row.drink,
        servingSize: "pint", sourceUrl: row.sourceUrl, observedAt: row.observedAt, source: "listed-menu",
      });
    }
    return { id: CIDER_LENS_ID, label: "Cider", prices, retry, status };
  }, [active, listed, retry, status]);
}
