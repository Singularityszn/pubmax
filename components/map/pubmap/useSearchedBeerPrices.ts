import { useEffect, useState } from "react";

import { compositeActionSignal } from "@/lib/authedFetch";
import type { ListedBeerPrice } from "@/lib/listedBeerPrices.server";

// The first beer search on a new server reads every London menu.
const READ_TIMEOUT_MS = 8000;

type Answer =
  | { status: "ready"; beerId: string; prices: ReadonlyMap<string, number> }
  | { status: "failed"; beerId: string };

export type SearchedBeerPrices = Answer | { status: "idle" } | { status: "loading" };

const IDLE: SearchedBeerPrices = { status: "idle" };
const LOADING: SearchedBeerPrices = { status: "loading" };

async function readPrices(beerId: string, signal: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch(`/api/map-search?beer=${beerId}`, { signal: compositeActionSignal([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]) });
    const { prices } = (await response.json()) as { prices?: ListedBeerPrice[] };
    return response.ok && prices ? { status: "ready", beerId, prices: new Map(prices) } : { status: "failed", beerId };
  } catch {
    return { status: "failed", beerId };
  }
}

/**
 * The London menu prices for the one beer a search names. The pins carry only
 * each pub's cheapest pint, so they cannot answer for a dearer beer.
 */
export function useSearchedBeerPrices(beerId: string | null): SearchedBeerPrices {
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    if (!beerId) return;
    const controller = new AbortController();
    void readPrices(beerId, controller.signal).then((next) => {
      if (!controller.signal.aborted) setAnswer(next);
    });
    return () => controller.abort();
  }, [beerId]);
  if (!beerId) return IDLE;
  return answer?.beerId === beerId ? answer : LOADING;
}
