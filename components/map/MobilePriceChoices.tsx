"use client";

import type { ReactNode } from "react";
import MapKey from "@/components/map/MapKey";
import PintCapMatchSummary from "@/components/map/PintCapMatchSummary";
import type { MapPriceLegendModel } from "@/lib/mapPriceLegend";
import type { PintCapMatches } from "@/lib/pintCapMatches";
import { usePintBudgetChoices } from "@/components/map/usePintBudgetChoices";
import { Button } from "@/components/ui/button";

import "./mobileFilterDisclosure.css";

export default function MobilePriceChoices({
  maxPrice,
  legend,
  drinkLabel,
  matches,
  lead,
  children,
  onMaxPriceChange,
  drinkControl,
  onClearFilters,
  refinementsActive = false,
}: {
  maxPrice: number | null;
  legend: MapPriceLegendModel;
  drinkLabel?: string | null;
  matches?: PintCapMatches | null;
  /** An event action within the additional filters, or above the standalone price controls. */
  lead?: ReactNode;
  children?: ReactNode;
  onMaxPriceChange: (price: number | null) => void;
  drinkControl?: ReactNode;
  onClearFilters?: () => void;
  refinementsActive?: boolean;
}) {
  const { options, active, choose, label, euro } = usePintBudgetChoices(maxPrice, onMaxPriceChange);
  const refinements = <>{lead}{children}<MapKey legend={legend} /></>;
  return (
    <div className="mobileMapFilters">
      {onClearFilters ? <Button type="button" variant="ghost" className="mobileFilterReset" onClick={onClearFilters}>Clear filters</Button> : lead}
      {drinkLabel || !legend.priceCapFilter ? null : (
        <fieldset className="mobilePriceChoices">
          <legend>Maximum pint price</legend>
          {/* The cap choices are ONE choice, so they share one edge and are
              divided by interior hairlines. The group wrapper exists so the
              edge belongs to the GROUP: with the border on each button, the
              first segment closed its own box and read as a container in its
              own right (design judgement 2026-08-01, finding 2.4). */}
          <div className="mobilePriceChoicesGroup">
            {options.map((cap) => {
              const on = cap === active;
              return (
                <button
                  type="button"
                  key={cap.label}
                  className={on ? "isActive" : ""}
                  aria-pressed={on}
                  onClick={() => { if (!on) choose(cap); }}
                >
                  {label(cap, true)}
                </button>
              );
            })}
          </div>
          <PintCapMatchSummary matches={euro ? null : matches} />
        </fieldset>
      )}
      {drinkControl}
      {onClearFilters ? (
        <details className="mobileFilterDisclosure" open={refinementsActive || undefined}>
          <summary>More filters{refinementsActive ? " · active" : ""}</summary>
          <div className="mobileFilterRefinements">{refinements}</div>
        </details>
      ) : <>{children}<MapKey legend={legend} /></>}
    </div>
  );
}
