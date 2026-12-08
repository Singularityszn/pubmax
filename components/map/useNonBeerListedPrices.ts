"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DrinkCategory } from "@/lib/drinks";
import type { NonBeerLane } from "@/lib/pourBudgetFilter";

type NonBeerListedIndex = Record<NonBeerLane, Record<string, number>>;

const EMPTY: NonBeerListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
const EMPTY_MAP: ReadonlyMap<string, number> = new Map();

function parseIndex(value: unknown): NonBeerListedIndex | null {
  if (!value || typeof value !== "object" || !("prices" in value)) return null;
  const prices = value.prices;
  if (!prices || typeof prices !== "object") return null;
  const result: NonBeerListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
  for (const lane of Object.keys(result) as NonBeerLane[]) {
    const records = (prices as Record<string, unknown>)[lane];
    if (!records || typeof records !== "object" || Array.isArray(records)) continue;
    for (const [id, price] of Object.entries(records)) {
      if (typeof price === "number" && Number.isSafeInteger(price) && price > 0) result[lane][id] = price;
    }
  }
  return result;
}

export function useNonBeerListedPrices(category: DrinkCategory | null): ReadonlyMap<string, number> {
  const [index, setIndex] = useState<NonBeerListedIndex>(EMPTY);
  const requested = useRef(false);
  const lane = category === "wine" ? "wine" : category === "cocktail" ? "cocktail" : category === "alcohol-free" ? "af" : category === "coffee" ? "coffee" : null;
  useEffect(() => {
    if (!lane || requested.current) return;
    requested.current = true;
    fetch("/data/london-nonbeer-listed.json")
      .then((response) => response.ok ? response.json() : null)
      .then((raw) => {
        const parsed = parseIndex(raw);
        if (parsed) setIndex(parsed);
      })
      .catch(() => undefined);
  }, [lane]);
  return useMemo(() => lane ? new Map(Object.entries(index[lane])) : EMPTY_MAP, [index, lane]);
}
