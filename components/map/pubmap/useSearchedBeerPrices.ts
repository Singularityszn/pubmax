import { useEffect, useState } from "react";

import type { ListedBeerPrice } from "@/lib/listedBeerPrices.server";

type Prices = ReadonlyMap<string, number>;

function readPrices(data: unknown): Prices | null {
  if (!data || typeof data !== "object" || !("prices" in data) || !Array.isArray(data.prices)) return null;
  return new Map((data.prices as ListedBeerPrice[]).filter(([id, price]) => typeof id === "string" && Number.isFinite(price)));
}

/**
 * The London menu prices for the one beer a search names. The pins carry only
 * each pub's cheapest pint, so they cannot answer for a dearer beer. Null when
 * no beer is named or the read failed.
 */
export function useSearchedBeerPrices(beerId: string | null): Prices | "loading" | null {
  const [answer, setAnswer] = useState<{ beerId: string; prices: Prices | null } | null>(null);
  useEffect(() => {
    if (!beerId) return;
    const controller = new AbortController();
    fetch(`/api/map-search?q=${beerId}&beer=${beerId}`, { signal: controller.signal })
      .then(async (response) => (response.ok ? readPrices(await response.json()) : null))
      .catch(() => null)
      .then((prices) => {
        if (!controller.signal.aborted) setAnswer({ beerId, prices });
      });
    return () => controller.abort();
  }, [beerId]);
  if (!beerId) return null;
  return answer?.beerId === beerId ? answer.prices : "loading";
}
