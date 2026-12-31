"use client";

import { createContext, useContext } from "react";

import { formatMoney, type PriceCurrency } from "@/lib/formatGbp";
import { chosenPintBudget, pintBudgetChoices, type PintPriceCap } from "@/lib/pintPriceCaps";

export type EuroBudget = {
  maxCents: number | null;
  prices: ReadonlyMap<string, number> | null;
  change: (cents: number | null) => void;
  beer?: string;
  retry?: () => void;
};

export const EuroBudgetContext = createContext<EuroBudget | null>(null);

export function useEuroLimit(pounds: number | null = null) {
  const budget = useContext(EuroBudgetContext);
  const limit = budget?.maxCents ?? null;
  const currency: PriceCurrency = budget ? "EUR" : "GBP";
  const maximum = budget ? (limit == null ? null : limit / 100) : pounds;
  const empty = limit != null && budget?.prices
    ? budget.prices.size ? "No pints within this limit." : "No pint prices in this view."
    : null;
  return { limit, empty, currency, maximum, euro: budget };
}

/** Keep the saved pound dial separate from a local euro limit. */
export function usePintBudgetChoices(pounds: number | null, change: (pounds: number | null) => void, dialOnly = false) {
  const { euro, maximum } = useEuroLimit(pounds);
  const { options, active } = pintBudgetChoices(maximum, !euro && dialOnly);
  const choose = (option: PintPriceCap) => {
    const value = chosenPintBudget(option);
    if (euro) euro.change(value === null ? null : Math.round(value * 100));
    else change(value);
  };
  const label = (option: PintPriceCap, short = false) => {
    if (!euro || chosenPintBudget(option) === null) return short ? option.shortLabel : option.label;
    const figure = formatMoney(option.maxPrice, "EUR");
    return short ? figure : `≤ ${figure}`;
  };
  return { options, active, choose, label, euro };
}
