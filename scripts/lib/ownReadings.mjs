import { isNamedDirectoryPint, isUnmeasuredPinPint } from "@/lib/branchPriceSource";
import { isComparablePintServing, isPintServingField } from "../../lib/comparablePint.mjs";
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
    if (row.menuOnly || row.standing !== "listed" || (row.lane !== "site-harvest" && row.lane !== "drink-price-update")) continue;
    if (row.category === "beer" && !pricesAPin(row)) continue;
    const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
    record(ownReadingKey(row.venueId, row.category), day);
    // A listed cider pint can coexist with a newer bottle or half. Preserve
    // the operator's priority when the new reading gives no measure.
    if (row.category === "other" && isComparablePintServing({ cheapestPint: row.servingSize }) &&
        (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim() ||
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

/** Match only a printed beer and its serving. The tap board spells $umo as Sumo. */
function beerServingKey(row) {
  const label = row.drinkLabel?.normalize("NFKD").toLowerCase()
    .replace(/^mad squirrel \$umo$/, "mad squirrel sumo").replace(/[^a-z0-9]/g, "");
  if (!label || !row.servingSize?.trim()) return null;
  return label + "|" + row.servingSize.trim().toLowerCase();
}

function partialBeerList(row) {
  if (row.lane !== "site-harvest") return null;
  if (row.publisher === "realalefinder.com" && /^https:\/\/www\.realalefinder\.com\/beerboard\/\?[a-z0-9-]+$/.test(row.sourceUrl)) {
    return "rotating";
  }
  // Belhaven's pub landing page names its featured everyday pints. A drinks
  // menu, a different product line or a missing measure is not that list.
  if (row.publisher === "belhaven.co.uk" && /^https:\/\/www\.belhaven\.co\.uk\/pubs\/[a-z0-9-]+\/[a-z0-9-]+\/?$/.test(row.sourceUrl) &&
      row.servingSize === "Pint" && /^(?:Carling|Belhaven Best|Tennent['’]?s)$/i.test(row.drinkLabel)) return "featured";
  return null;
}

/** Only a partial list on its own can retain older prices for missing beers. */
export function beerBoardServings(heldRows, curatedDays) {
  const boards = new Map();
  const other = new Set();
  for (const row of heldRows) {
    if (row.standing !== "listed" || row.category !== "beer") continue;
    const id = row.venueId;
    if (other.has(id) || curatedDays.has(ownReadingKey(id, "beer"))) continue;
    const key = beerServingKey(row);
    const kind = partialBeerList(row);
    const board = boards.get(id);
    if (!key || !kind || (board && board.kind !== kind)) {
      other.add(id);
      boards.delete(id);
      continue;
    }
    const servings = board?.servings ?? new Set();
    servings.add(key);
    boards.set(id, { kind, servings });
  }
  return boards;
}

function canSupplement(board, sourceId, row) {
  if (!board || row.category !== "beer") return false;
  if (board.kind === "rotating") return sourceId === "spooners-uk" || sourceId === "guinness-index-uk";
  if (board.kind !== "featured") return false;
  // Every featured beer is a pint. An unmeasured menu row can fill a
  // missing beer, but the same product must keep the operator's price.
  if (sourceId === "pinpint-uk" && row.menuOnly && isUnmeasuredPinPint(row)) {
    const pint = beerServingKey({ ...row, servingSize: "Pint" });
    return !!pint && !board.servings.has(pint);
  }
  return isNamedDirectoryPint(row) &&
    ((sourceId === "guinndex-uk" && row.publisher === "Guinndex") ||
      (sourceId === "cheapestpint-uk" && row.publisher === "Cheapest Pint"));
}

/** Keep only the missing named branch servings. No supplemental amount can price a pin. */
export function datedListing(row, sourceId, previousSnapshot, baselineDays, beerBoards) {
  const baseline = baselineDays.get(listingReadingKey(row));
  if (baseline && typeof row.observedAt === "string" && baseline > row.observedAt.slice(0, 10)) {
    const board = beerBoards.get(row.venueId);
    if (!canSupplement(board, sourceId, row)) return null;
    const serving = beerServingKey(row);
    if (!serving || board.servings.has(serving)) return null;
    return { ...row, menuOnly: true };
  }
  return sourceId === "guinness-index-uk" && previousSnapshot ? { ...row, menuOnly: true } : row;
}
