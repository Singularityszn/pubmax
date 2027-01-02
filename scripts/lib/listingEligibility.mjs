import { isReviewedGapRead } from "@/lib/harvest/listingPackRows";
import { GUINNDEX_SOURCE_ID } from "@/lib/harvest/guinndex";
import { isChesterMenuPrice, isLondonPintFinderPrice, isNamedDirectoryPint } from "@/lib/branchPriceSource";
import { PINT_PAGES } from "@/lib/harvest/pintPageListings";
import { isArchivedPint, PINT_PRICE_ARCHIVE } from "@/lib/harvest/pintPriceArchive";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { ownReadingKey, pricesAPin } from "./ownReadings.mjs";
import { hasRecordedHarvestPermission } from "@/lib/harvest/sourcePolicy";

export function allowedListingUrl(row, source, host, isAllowed) {
  try {
    const url = new URL(row?.sourceUrl);
    if (source?.kind === "price-listing" && !hasRecordedHarvestPermission(url.href)) return null;
    return source?.access.allowed && url.host === host && isAllowed(url.href) ? url : null;
  } catch {
    return null;
  }
}

// These pages name the previous business. Keep the original observations in
// their source packs, out of the new operator's menu and comparison results.
const formerBusinessPages = new Set([
  // Cosy Club left The Riverwalk. Remo Lounge trades there now.
  // https://camra.org.uk/pubs/remo-lounge-durham-187479
  "https://guinndex.co.uk/pub/cosy-club-durham",
  // Wetherspoon left in June. Friar Limited reopened this pub on 13 July.
  // https://www.centrallancs.camra.org.uk/viewnode.php?id=286881
  "https://guinndex.co.uk/pub/the-grey-friar-jd-wetherspoon-preston",
  // The Yates page has only a read date. The new sign in Sheffield is Barkers & Co.
  "https://guinndex.co.uk/pub/yates-sheffield-sheffield",
  "https://pubwatchuk.co.uk/south-east/venue/rural-south-east--the-beech-house--n14066949802",
  "https://pubwatchuk.co.uk/london/venue/london--dean-s-bar--n311877348",
  "https://guinndex.co.uk/pub/leather-and-lace-bar-and-grill-bridgwater",
]);

export function listingPredatesOperator(row, url, leftOn) {
  if (formerBusinessPages.has(url.href)) return true;
  const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
  // Reading a London Pint Finder page today cannot date an undated quote
  // after a change of operator. Its dated menus still use the normal cutoff.
  if (leftOn && row.dateBasis === "read" && url.hostname === "londonpintfinder.com") return true;
  if (!day) return false;
  if (url.href === "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon" && day <= "2026-11-08") return true;
  return Boolean(leftOn && day <= leftOn);
}

/** The same public menu URL can occur on hundreds of drink rows. Never
 * share a decision across publishers, source packs or builds. */
export function listingUrlReader(source, isAllowed) {
  const host = source ? new URL(source.url).host : null;
  const urls = new Map();
  return (row) => {
    const key = row?.sourceUrl;
    if (!urls.has(key)) urls.set(key, allowedListingUrl(row, source, host, isAllowed));
    return urls.get(key);
  };
}

const UNSOURCED_READ_DATED = new Set(["crowdsourced", null]);

/** Fill each unpinned pub and category from named-source read-dated rows, then from reviewed Guinndex gap reads. */
export function fillUnpricedGaps(readDated, priced, solePartialSource, push, report) {
  const gapReads = [];
  const readPins = new Set();
  const fill = (bundleRow, isPinned) => {
    const key = ownReadingKey(bundleRow.venueId, bundleRow.category);
    if (isPinned(key)) {
      report.droppedReadDatedOnPriced = (report.droppedReadDatedOnPriced ?? 0) + 1;
      return;
    }
    push(bundleRow);
    if (pricesAPin(bundleRow)) readPins.add(key);
  };
  for (const { bundleRow, row, sourceId } of readDated) {
    const partialSource = solePartialSource.get(ownReadingKey(bundleRow.venueId, bundleRow.category));
    // A named extra drink from a public pub page can appear on the menu
    // without replacing the dated pint or contributing to estimates.
    if (sourceId === "out-in-chester" && bundleRow.menuOnly && isChesterMenuPrice(bundleRow)) {
      push(bundleRow);
    } else if (sourceId === "london-pint-finder" && isLondonPintFinderPrice(bundleRow)) {
      const key = ownReadingKey(bundleRow.venueId, bundleRow.category);
      if (bundleRow.menuOnly || priced.has(key) || readPins.has(key)) push({ ...bundleRow, menuOnly: true });
      else fill(bundleRow, () => false);
    } else if (sourceId === PINT_PAGES.sourceId && row.priceSource === PINT_PAGES.publisher &&
        (row.additional || (bundleRow.category === "beer" && priced.has(ownReadingKey(bundleRow.venueId, "beer"))))) {
      push({ ...bundleRow, menuOnly: true });
    } else if (sourceId === GUINNDEX_SOURCE_ID && isReviewedGapRead(row)) gapReads.push(bundleRow);
    else if (UNSOURCED_READ_DATED.has(row.priceSource ?? null)) report.droppedReadDatedUnsourced = (report.droppedReadDatedUnsourced ?? 0) + 1;
    else if (sourceId === GUINNDEX_SOURCE_ID && isNamedDirectoryPint(bundleRow) && partialSource === "pubexchange-uk") {
      push({ ...bundleRow, menuOnly: true });
    } else if (sourceId === PINT_PRICE_ARCHIVE.sourceId && isArchivedPint(row) && partialSource === "guinness-map-uk" &&
        namedComparisonDrinkKey(bundleRow.drinkLabel ?? "") && !/guinness/i.test(bundleRow.drinkLabel)) {
      // A Guinness report says nothing about the archive's other named beer.
      // Keep its original read date and leave the dated pint in comparisons.
      push({ ...bundleRow, menuOnly: true });
    } else fill(bundleRow, (key) => priced.has(key));
  }
  for (const bundleRow of gapReads) fill(bundleRow, (key) => priced.has(key) || readPins.has(key));
}
