import { isPintServingField } from "../../lib/comparablePint.mjs";
import { isLivePintBundleRow } from "../../lib/priceRowEligibility.mjs";
import { listedPriceExpired } from "../../lib/priceTier.ts";

/** The key a venue's own reading of one drink category is filed under. */
export function ownReadingKey(venueId, category) {
  return `${venueId}|${category}`;
}

/**
 * The newest day each venue's own prices of each drink category were read:
 * the curated pint on record, or any listed row the pub's own site or a
 * reviewed publish gave. Keyed by `ownReadingKey`.
 */
export function ownReadingDays(heldRows, curatedDays) {
  const days = new Map(curatedDays);
  for (const row of heldRows) {
    if (row.standing !== "listed" || (row.lane !== "site-harvest" && row.lane !== "drink-price-update")) continue;
    const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
    const key = ownReadingKey(row.venueId, row.category);
    if (day && !(days.get(key) >= day)) days.set(key, day);
  }
  return days;
}

/** True when a bundle row could price a map pin at `now`: a live pint inside the listed window. */
export function pricesAPin(row, now) {
  return isPintServingField(row.servingSize) && isLivePintBundleRow(row) && !listedPriceExpired(row.observedAt, now);
}

/**
 * The keys whose price on record could already price a map pin at `now`: a
 * held listed row that `pricesAPin`, or a curated pint in `curatedPinned`.
 */
export function pinnedReadingKeys(heldRows, curatedPinned, now) {
  const keys = new Set(curatedPinned);
  for (const row of heldRows) {
    if (row.standing === "listed" && pricesAPin(row, now)) keys.add(ownReadingKey(row.venueId, row.category));
  }
  return keys;
}
