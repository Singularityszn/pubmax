"use client";

import { useMapBudget } from "@/components/map/twentyBuys/BudgetContext";
import { useSyncExternalStore } from "react";

import type { DrinkCategory } from "@/lib/drinks";
import { MAP_PRICE_BAND_CHIPS, setMapPriceBandChoice, type MapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import { setTwentyBuysOn, subscribeTwentyBuys, twentyBuysOn, twentyBuysUnits } from "@/lib/twentyBuys";

import { MapChip, MapChipRow } from "./MapChipRow";

/**
 * The lead of the phone map's second chip row (#3913): the £20 lens switch,
 * then the price bands. The lens chip names its unit while it is on, so the
 * row says what the pins are counting.
 */
export default function MapLensChips({
  lensDrink,
  priceBand,
}: {
  /** The drink the lens counts, or null when the map cannot offer the lens. */
  lensDrink: DrinkCategory | null;
  /** The chosen band, or null when the pins do not print pint figures. */
  priceBand: MapPriceBandChoice | null;
}) {
  const budget = useMapBudget();
  const lensOn = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  if (!lensDrink && !priceBand) return null;
  return (
    <MapChipRow label="Price filters">
      {lensDrink ? (
        <MapChip tone="lens" pressed={lensOn} onClick={() => setTwentyBuysOn(!lensOn)}>
          {budget} buys{lensOn ? ` · ${twentyBuysUnits(lensDrink)[1]}` : ""}
        </MapChip>
      ) : null}
      {priceBand ? MAP_PRICE_BAND_CHIPS.map((chip) => (
        <MapChip key={chip.id} pressed={priceBand === chip.id} onClick={() => setMapPriceBandChoice(chip.id)}>
          {chip.id === "all" ? null : <span className="mapChipBandDot" data-band={chip.id} aria-hidden="true" />}
          {chip.label}
        </MapChip>
      )) : null}
    </MapChipRow>
  );
}
