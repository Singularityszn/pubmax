"use client";

import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { drinkBudgetChoices } from "@/lib/drinkBudgetChoices";
import { formatPence } from "@/lib/formatGbp";
import type { PourLaneId } from "@/lib/landingPourData";

import "./drinkBudgetSheet.css";

/** One price limit for the drink on the map, with how many pubs in view each limit keeps. */
export default function DrinkBudgetSheet({ lane, drink, maxPence, readPrices, status, onRetry, onChange }: {
  lane: PourLaneId;
  /** The drink inside a sentence: "pint", "Guinness", "wine". */
  drink: string;
  maxPence: number | null;
  /** Every comparable price in view, in pence, before a limit. Null when the map cannot count them. */
  readPrices: () => number[] | null;
  status: "idle" | "loading" | "ready" | "partial" | "degraded";
  onRetry?: () => void;
  onChange: (maxPence: number | null) => void;
}) {
  const prices = useMemo(() => readPrices(), [readPrices]);
  const counted = status === "ready" ? prices : null;
  const count = (limit: number | null) => counted?.filter((price) => limit === null || price <= limit).length ?? 0;
  return (
    <fieldset className="drinkBudgetSheet">
      <legend>Show {drink} prices up to your limit.</legend>
      {status === "degraded" ? (
        <div className="drinkBudgetFailed">
          <p role="status">We could not read the {drink} prices just now.</p>
          {onRetry ? <Button type="button" variant="secondary" onClick={onRetry}>Retry</Button> : null}
        </div>
      ) : status === "ready" && counted?.length === 0 ? <p role="status">No {drink} prices in this view. Move the map to look somewhere else.</p> : null}
      {[null, ...drinkBudgetChoices(lane, maxPence)].map((limit) => (
        <label key={limit ?? "any"} className="drinkBudgetRow">
          <input type="radio" name="drink-budget" checked={maxPence === limit} onChange={() => onChange(limit)}
            onClick={() => { if (maxPence === limit) onChange(limit); }} />
          <span className="drinkBudgetFigure">{limit === null ? "Any price" : formatPence(limit)}</span>
          {counted?.length ? <span className="drinkBudgetCount">{count(limit)} {count(limit) === 1 ? "pub" : "pubs"}</span> : null}
        </label>
      ))}
    </fieldset>
  );
}
