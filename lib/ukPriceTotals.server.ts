import "server-only";

import { counts } from "@/public/data/uk_prices/manifest.json";

/** The published collection includes menu-only listings and venues with estimates alone. */
export type UkPriceTotals = { listed: number; estimates: number; venues: number };

export function readUkPriceTotals(): UkPriceTotals | null {
  const { rows, venues, byStanding } = counts;
  const { listed, estimate: estimates } = byStanding;
  if (![listed, estimates, venues].every(Number.isSafeInteger) ||
      listed < 0 || estimates < 0 || venues < 1 || venues > rows || listed + estimates !== rows) return null;
  return { listed, estimates, venues };
}
