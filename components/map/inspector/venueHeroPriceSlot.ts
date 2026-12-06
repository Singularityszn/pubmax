"use client";

import { createContext, useContext } from "react";

/**
 * The element beside the pub's name that shows its price. The action card's
 * summary portals its price cell here, so the sheet still prints the price
 * once. Null outside the venue sheet, where the summary keeps its own cell.
 */
export const VenueHeroPriceSlotContext = createContext<HTMLElement | null>(null);

export function useVenueHeroPriceSlot(): HTMLElement | null {
  return useContext(VenueHeroPriceSlotContext);
}
