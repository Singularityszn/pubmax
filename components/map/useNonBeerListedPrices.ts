"use client";

import { useEffect, useMemo, useState } from "react";
import type { DrinkCategory } from "@/lib/drinks";
import { nonBeerPourLane, type NonBeerListedIndex, type ListedPourObservation, type NonBeerLane } from "@/lib/landingNonBeerEligibility";

const EMPTY: NonBeerListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
const EMPTY_MAP: ReadonlyMap<string, ListedPourObservation> = new Map();

function parseIndex(value: unknown): NonBeerListedIndex | null {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 2 || !("prices" in value)) return null;
  const prices = value.prices;
  if (!prices || typeof prices !== "object") return null;
  const result: NonBeerListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
  for (const lane of Object.keys(result) as NonBeerLane[]) {
    const records = (prices as Record<string, unknown>)[lane];
    if (!records || typeof records !== "object" || Array.isArray(records)) return null;
    for (const [id, price] of Object.entries(records)) {
      if (!price || typeof price !== "object") return null;
      const row = price as ListedPourObservation;
      if (Number.isSafeInteger(row.pricePence) && row.pricePence > 0 && typeof row.drink === "string" && row.drink &&
        (row.servingSize === null || typeof row.servingSize === "string") && typeof row.sourceUrl === "string" && row.sourceUrl && typeof row.observedAt === "string") result[lane][id] = row;
      else return null;
    }
  }
  return result;
}

export function useNonBeerListedPrices(category: DrinkCategory | null, cityId: string) {
  const [index, setIndex] = useState<NonBeerListedIndex>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const lane = nonBeerPourLane(category);
  useEffect(() => {
    if (!lane || cityId !== "london" || loaded) return;
    const controller = new AbortController();
    fetch("/data/london-nonbeer-listed.json?v=2", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((raw) => {
        const parsed = parseIndex(raw);
        if (parsed && !controller.signal.aborted) {
          setIndex(parsed);
          setLoaded(true);
        } else if (!controller.signal.aborted) setFailed(true);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [cityId, lane, loaded]);
  const prices = useMemo(() => cityId === "london" && lane ? new Map(Object.entries(index[lane])) : EMPTY_MAP, [cityId, index, lane]);
  const status = !lane || cityId !== "london" ? "idle" : loaded ? "ready" : failed ? "degraded" : "loading";
  return { prices, status } as const;
}
