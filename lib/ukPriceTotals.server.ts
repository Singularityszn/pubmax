import "server-only";

import { isCiderLabel } from "@/lib/beerPintServing";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { isLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

/** Listed prices we hold across the UK. An estimate is not one, and a closed pub has none. */
export type UkPriceTotals = { pints: number; otherDrinks: number };

/**
 * Cider is filed as "other". A serving that says only "Draught" is a pint, for cider as for beer in this list.
 * A pint of cola is not, and a shandy is a mixed drink, not a pint of cider.
 */
function isPintPrice(row: UkPriceBundleRow): boolean {
  if (row.category === "beer") return isLivePintBundleRow(row);
  if (row.category === "alcohol-free") return isPintServingField(row.servingSize);
  return row.category === "other" && isPintServingField(row.servingSize) && isCiderLabel(row.drinkLabel);
}

/**
 * Counted once, by scripts/build_discover_board.mjs. Pages read the answer with readUkPriceTotals.
 * An incomplete read throws, so no page prints a short count.
 */
export async function countUkPrices(): Promise<UkPriceTotals> {
  const { status, byVenue } = await ukPriceBundleRowsByVenue();
  const totals: UkPriceTotals = { pints: 0, otherDrinks: 0 };
  for (const [id, rows] of byVenue) {
    if (isVerifiedClosedVenue(id)) continue;
    for (const row of authoritativeBundleRows(rows)) totals[isPintPrice(row) ? "pints" : "otherDrinks"] += 1;
  }
  if (status !== "ready" || !totals.pints) throw new Error("uk price totals: the price read is incomplete");
  return totals;
}
