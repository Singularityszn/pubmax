import { useCallback, useMemo, useState } from "react";

import { useSearchedBeerPrices } from "@/components/map/pubmap/useSearchedBeerPrices";
import { findBrand } from "@/lib/drinkBrands";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";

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
