"use client";

import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { drinkBudgetChoices } from "@/lib/drinkBudgetChoices";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import type { PourLaneId } from "@/lib/landingPourData";

import "./drinkBudgetSheet.css";

/** One price limit for the drink on the map, with how many pubs in view each limit keeps. */
export default function DrinkBudgetSheet({ lane, drink, maxPence, currency, readPrices, status, onRetry, onChange }: {
  lane: PourLaneId;
  currency?: PriceCurrency;
  /** The drink inside a sentence: "pint", "Guinness", "wine". */
  drink: string;
  maxPence: number | null;
  /**
   * The comparable prices in view, in pence. `upToPence` is the highest limit they are complete for,
   * or null when they are complete for every limit. Null when the map cannot count them.
   */
  readPrices: () => { prices: number[]; upToPence: number | null } | null;
  status: "idle" | "loading" | "ready" | "partial" | "degraded";
  onRetry?: () => void;
  onChange: (maxPence: number | null) => void;
}) {
  const read = useMemo(() => readPrices(), [readPrices]);
  const counted = status === "ready" ? read : null;
  const noPrices = counted?.upToPence === null && counted.prices.length === 0;
  const countLabel = (limit: number | null) => {
    if (!counted || noPrices || (counted.upToPence !== null && (limit === null || limit > counted.upToPence))) return null;
    const pubs = counted.prices.filter((price) => limit === null || price <= limit).length;
    return `${pubs} ${pubs === 1 ? "pub" : "pubs"}`;
  };
  return (
    <fieldset className="drinkBudgetSheet">
      <legend>Show {drink} prices up to your limit.</legend>
      {status === "degraded" ? (
        <div className="drinkBudgetFailed">
          <p role="status">We could not read the {drink} prices just now.</p>
          {onRetry ? <Button type="button" variant="secondary" onClick={onRetry}>Retry</Button> : null}
        </div>
      ) : noPrices ? <p role="status">No {drink} prices in this view. Move the map to look somewhere else.</p> : null}
      {[null, ...drinkBudgetChoices(lane, maxPence)].map((limit) => (
        <label key={limit ?? "any"} className="drinkBudgetRow">
          <input type="radio" name="drink-budget" checked={maxPence === limit} onChange={() => onChange(limit)}
            onClick={() => { if (maxPence === limit) onChange(limit); }} />
          <span className="drinkBudgetFigure">{limit === null ? "Any price" : formatMoneyPence(limit, currency)}</span>
          {countLabel(limit) ? <span className="drinkBudgetCount">{countLabel(limit)}</span> : null}
        </label>
      ))}
    </fieldset>
  );
}
