import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

/** The general low/no filter also accepts low-strength beers. A named 0.0 needs its own evidence. */
export function listedZeroDrink(rows: readonly UkPriceBundleRow[]) {
  let newest: { name: string; observedAt: number } | null = null;
  for (const row of authoritativeBundleRows(rows)) {
    if (row.category !== "alcohol-free" || row.standing !== "listed" || !row.sourceUrl) continue;
    const name = row.drinkLabel?.trim();
    if (!name || name.length > 48 || !/[a-z]/i.test(name) || !/(?<![\d.,])\b0[.,]0+\b/.test(name)) continue;
    // A mixed label must never advertise a non-zero drink as a zero.
    if (Array.from(name.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)).some(([strength]) => /[1-9]/.test(strength))) continue;
    const observedAt = pintObservationTime(row.observedAt);
    if (observedAt !== null && (!newest || observedAt > newest.observedAt)) newest = { name, observedAt };
  }
  return newest;
}
