import { isCiderLabel } from "@/lib/beerPintServing";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";

/** Spooners publishes the outlet's complete menu. A later single-brand price
 * updates that beer without retiring the other drinks in the same reading. */
export function isBranchBeerMenu(url: string | null): boolean {
  return !!url && /^https:\/\/chneau\.github\.io\/spooners\/\?venue=[1-9]\d*$/.test(url);
}

/** These directories only cover Wetherspoon pubs. Match the exact source page. */
export function isWetherspoonPricePage(url: string | null): boolean {
  return isBranchBeerMenu(url) || url === "https://spoons.jackburgess.co.uk/";
}

/** A named pint on an individual pub page can fill a gap in a partial list. */
export function isNamedDirectoryPint(row: Record<string, unknown>): boolean {
  if (row.category !== "beer" || row.servingSize !== "Pint" || typeof row.sourceUrl !== "string" ||
      typeof row.drinkLabel !== "string" || !namedComparisonDrinkKey(row.drinkLabel) || isCiderLabel(row.drinkLabel)) return false;
  if (row.publisher === "Guinndex") {
    return row.drinkLabel === "Guinness" && /^https:\/\/guinndex\.co\.uk\/pub\/[a-z0-9-]+\/?$/.test(row.sourceUrl);
  }
  return row.publisher === "Cheapest Pint" && /^https:\/\/www\.cheapestpint\.uk\/pub\/[a-z0-9,-]+\/?$/.test(row.sourceUrl);
}

/** PinPint names drinks separately from its pint headline, without a measure. */
export function isUnmeasuredPinPint(row: { publisher?: unknown; sourceUrl?: unknown; servingSize?: unknown }): boolean {
  return row.publisher === "PinPint" && row.servingSize === "Not stated" && typeof row.sourceUrl === "string" &&
    /^https:\/\/pinpint\.io\/pint-prices\/pub\/[a-z0-9-]+-osm[nwr]\d+\/$/.test(row.sourceUrl);
}
