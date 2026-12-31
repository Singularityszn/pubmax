import { createContext, useContext } from "react";

import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";
import { useShownPlace } from "@/lib/shownPlaceName";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";

// Search gets the same zone comparison as the Pint Index.
export const MapPricesReadContext = createContext<string | null>(null);

/** How many prices we list across the UK, for the phone search before a person types. */
export const UkPriceTotalsContext = createContext<UkPriceTotals | null>(null);

/** The country's totals say nothing about a town, so a map that names one off its own city prints none. */
export function useUkPriceTotals(): UkPriceTotals | null {
  const totals = useContext(UkPriceTotalsContext);
  const shown = useShownPlace();
  return shown?.away && shown.name !== WHOLE_MAP_NAME ? null : totals;
}
