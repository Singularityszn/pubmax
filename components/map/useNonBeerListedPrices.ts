"use client";

import { useCallback, useEffect, useMemo, useReducer } from "react";
import { drinkSubtypeFromText, drinkSubtypeMembers, parseDrinkSubtypeParam, TEA_SUBTYPE_ID } from "@/lib/drinkSubtypes";
import { isHttpUrl } from "@/lib/httpUrl.mjs";
import type { DrinkCategory } from "@/lib/drinks";
import type { ListedPourObservation } from "@/lib/listedPourObservation";
import { FIRST_LISTED_LANES, transitionNonBeerListedRead, type MapListedIndex } from "@/lib/nonBeerListedRead";
import { pourLaneFor } from "@/lib/pourBudgetFilter";

const LATER_LISTED_LANES = ["cider", "prosecco", "gin", "soft"] as const;

const EMPTY_MAP: ReadonlyMap<string, ListedPourObservation> = new Map();

function isObservation(price: unknown): price is ListedPourObservation {
  if (!price || typeof price !== "object") return false;
  const row = price as ListedPourObservation;
  return Number.isSafeInteger(row.pricePence) && row.pricePence > 0 && typeof row.drink === "string" && !!row.drink &&
    (row.servingSize === null || typeof row.servingSize === "string") && typeof row.sourceUrl === "string" &&
    !!row.sourceUrl && typeof row.observedAt === "string";
}

function parseIndex(value: unknown): MapListedIndex | null {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 2 || !("prices" in value)) return null;
  const prices = value.prices;
  if (!prices || typeof prices !== "object") return null;
  const result: MapListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
  for (const lane of [...FIRST_LISTED_LANES, ...LATER_LISTED_LANES]) {
    const records = (prices as Record<string, unknown>)[lane];
    const required = (FIRST_LISTED_LANES as readonly string[]).includes(lane);
    if (records === undefined && !required) continue;
    if (!records || typeof records !== "object" || Array.isArray(records)) return null;
    const rows = Object.entries(records);
    if (!rows.every((entry): entry is [string, ListedPourObservation] => isObservation(entry[1]))) return null;
    result[lane] = Object.fromEntries(rows);
  }
  if ("softDrinks" in prices && prices.softDrinks && typeof prices.softDrinks === "object") {
    result.softDrinks = {};
    for (const [id, rows] of Object.entries(prices.softDrinks)) {
      if (Array.isArray(rows)) result.softDrinks[id] = rows.filter(isObservation);
    }
  }
  if ("tea" in prices && prices.tea && typeof prices.tea === "object") {
    result.tea = Object.fromEntries(Object.entries(prices.tea).filter(([, row]) => isObservation(row)));
  }
  return result;
}

export function useNonBeerListedPrices(category: DrinkCategory | null, cityId: string, drinkSubtype?: string) {
  const [read, dispatch] = useReducer(transitionNonBeerListedRead, { phase: "loading", attempt: 0 });
  const loaded = read.phase === "ready";
  const attempt = read.attempt;
  const retry = useCallback(() => dispatch({ type: "retry" }), []);
  const named = pourLaneFor(category, drinkSubtype);
  const lane = named === "beer" || named === "guinness" ? null : named;
  const subtype = category === "soft-drink" ? parseDrinkSubtypeParam(drinkSubtype, category) : null;
  const active = cityId === "london" ? lane ?? subtype?.id : null;
  useEffect(() => {
    if (!active || loaded) return;
    const controller = new AbortController();
    dispatch({ type: "start" });
    fetch("/data/london-nonbeer-listed.json?v=2&soft=1&tea=1&pour=1", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((raw) => {
        const parsed = parseIndex(raw);
        // A copy from before this drink was added has no answer for it, which is not "no prices".
        if (parsed && (!lane || parsed[lane]) && !controller.signal.aborted) {
          dispatch({ type: "ready", attempt, index: parsed });
        } else if (!controller.signal.aborted) dispatch({ type: "failed", attempt });
      })
      .catch(() => { if (!controller.signal.aborted) dispatch({ type: "failed", attempt }); });
    return () => controller.abort();
  }, [active, lane, loaded, attempt]);
  const prices = useMemo(() => {
    if (!active || read.phase !== "ready") return EMPTY_MAP;
    if (lane) return new Map(Object.entries(read.index[lane] ?? {}));
    if (!subtype) return EMPTY_MAP;
    if (subtype.id === TEA_SUBTYPE_ID) return new Map(Object.entries(read.index.tea ?? {}));
    const members = new Set(drinkSubtypeMembers(subtype).map((member) => member.id));
    const matches = new Map<string, ListedPourObservation>();
    for (const [id, rows] of Object.entries(read.index.softDrinks ?? {})) {
      // Match the subtype page's cheapest serving, then newest observation and printed name.
      const best = rows.filter((row) => {
        const hit = drinkSubtypeFromText(row.drink, "soft-drink");
        return hit && members.has(hit.id) && isHttpUrl(row.sourceUrl);
      }).sort((a, b) => a.pricePence - b.pricePence ||
        Date.parse(b.observedAt || "0") - Date.parse(a.observedAt || "0") || a.drink.localeCompare(b.drink))[0];
      if (best) matches.set(id, best);
    }
    return matches;
  }, [active, read, lane, subtype]);
  const missing = read.phase === "ready" && lane !== null && !read.index[lane];
  return { prices, status: !active ? "idle" : missing ? "degraded" : read.phase, retry, subtypeOnly: !!subtype || lane === "prosecco" } as const;
}
