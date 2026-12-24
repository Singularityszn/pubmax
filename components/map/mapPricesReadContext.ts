import { createContext } from "react";

import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";

// Search gets the same zone comparison as the Pint Index.
export const MapPricesReadContext = createContext<string | null>(null);

/** How many prices we list across the UK, for the phone search before a person types. */
export const UkPriceTotalsContext = createContext<UkPriceTotals | null>(null);
