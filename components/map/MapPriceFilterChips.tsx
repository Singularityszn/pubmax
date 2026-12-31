"use client";

// The max pint price cap, as chips. It lives inside Layers beside the price
// key: the cap is a reader control, and a reader control does not float over
// the pins (see lib/mapSurfaceChrome.ts).

import PintCapMatchSummary from "@/components/map/PintCapMatchSummary";
import { pintBudgetForControls, withPintBudget } from "@/lib/mapSearchView";
import type { PintCapMatches } from "@/lib/pintCapMatches";
import { usePintBudgetChoices } from "@/components/map/usePintBudgetChoices";
import type { Filters } from "@/lib/venues";

// The caps are the one shared set (lib/pintPriceCaps.ts): the phone sheet and
// the rail slider offer exactly these. "Any" is the one OFF value, or picking
// it leaves a cap behind that no control reads back (see NO_PINT_PRICE_CAP).

export default function MapPriceFilterChips({
  filters,
  onFiltersChange,
  onPicked,
  matches,
}: {
  filters: Filters;
  onFiltersChange: (filters: Filters) => void;
  onPicked: () => void;
  matches?: PintCapMatches | null;
}) {
  const { options, active, choose, label, euro } = usePintBudgetChoices(pintBudgetForControls(filters),
    (value) => onFiltersChange(withPintBudget(filters, value)));
  return (
    <div className="mapLayersPriceBlock">
      <p className="mapLayersSectionLabel">Maximum pint price</p>
      <div
        className="mapLayersPriceOptions"
        role="group"
        aria-label="Max pint price"
      >
        {options.map((option) => {
          const on = option === active;
          return (
            <button
              key={option.label}
              type="button"
              className={on ? "mapLayersPriceChip isOn" : "mapLayersPriceChip"}
              aria-pressed={on}
              onClick={() => {
                if (!on) choose(option);
                onPicked();
              }}
            >
              <i
                className={`mapLayersPriceDot ${option.tone}`}
                aria-hidden="true"
              />
              {label(option)}
            </button>
          );
        })}
      </div>
      <PintCapMatchSummary matches={euro ? null : matches} />
    </div>
  );
}
