import { isPintServingField } from "../../lib/comparablePint.mjs";
import { isLivePintBundleRow } from "../../lib/priceRowEligibility.mjs";
import { isCiderLabel } from "@/lib/beerPintServing";

/** The key a venue's own reading of one drink category is filed under. */
export function ownReadingKey(venueId, category) {
  return `${venueId}|${category}`;
}

// Cider shares the public "other" category with aperitifs and hot drinks.
// Only its pint listings need the more specific comparison below.
export function listingReadingKey(row) {
  const ciderPint = row.category === "other" && isPintServingField(row.servingSize) && isCiderLabel(row.drinkLabel);
  return ownReadingKey(row.venueId, ciderPint ? "cider-pint" : row.category);
}

/**
 * The newest day each venue's own prices of each drink category were read:
 * the curated pint on record, or any listed row the pub's own site or a
 * reviewed publish gave. Keyed by `ownReadingKey`.
 */
export function ownReadingDays(heldRows, curatedDays) {
  const days = new Map(curatedDays);
  function record(key, day) {
    if (day && !(days.get(key) >= day)) days.set(key, day);
  }
  for (const row of heldRows) {
    if (row.standing !== "listed" || (row.lane !== "site-harvest" && row.lane !== "drink-price-update")) continue;
    if (row.category === "beer" && !pricesAPin(row)) continue;
    const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
    record(ownReadingKey(row.venueId, row.category), day);
    // Keep the venue's own cider, including brands without the word cider.
    // A pint or an unnamed reading could also be cider, so keep its priority.
    if (row.category === "other" && (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim() ||
        isPintServingField(row.servingSize) || isCiderLabel(row.drinkLabel))) {
      record(ownReadingKey(row.venueId, "cider-pint"), day);
    }
  }
  return days;
}

/** True when a bundle row could price a map pin. */
export function pricesAPin(row) {
  return isPintServingField(row.servingSize) && isLivePintBundleRow(row);
}

/**
 * The keys whose price on record could already price a map pin: a
 * held listed row that `pricesAPin`, or a curated pint in `curatedPinned`.
 */
export function pinnedReadingKeys(heldRows, curatedPinned) {
  const keys = new Set(curatedPinned);
  for (const row of heldRows) {
    if (row.standing === "listed" && pricesAPin(row)) keys.add(ownReadingKey(row.venueId, row.category));
  }
  return keys;
}
