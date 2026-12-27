import { isPintServingField } from "@/lib/comparablePint.mjs";
import { isCiderLabel } from "@/lib/beerPintServing";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";

/** A rotating tap board lists individual drinks in these menu categories. */
export function isTapBoardCategory(category: unknown): boolean {
  return category === "beer" || category === "other" || category === "alcohol-free";
}

/** A menu can retain an unspecified pour, a package or a fractional serving
 * without supplying a price for a draught pint or a standard wine measure. */
export function isOperatorMenuOnlyServing(category: unknown, servingSize: unknown): boolean {
  if (servingSize === "Not stated") return true;
  if (servingSize === "125 (unit not stated)" || servingSize === "175 (unit not stated)") {
    return category === "wine" || category === "alcohol-free";
  }
  if (servingSize === "Schooner" || servingSize === "Stein") return category === "beer" || category === "other";
  if (servingSize === "5 litre mini keg") return category === "beer";
  // The price is the printed total for the group. It is never divided into
  // individual pints or compared with a single shot.
  if (servingSize === "2pt pitcher") return category === "beer" || category === "other";
  if (servingSize === "4 pints" || servingSize === "6 pints") return category === "beer";
  if (category === "shot") return servingSize === "Shot" || servingSize === "6 shots";
  if (category === "cocktail") {
    return servingSize === "Half serve" || servingSize === "Sharing serve" || servingSize === "Carafe, serves 4";
  }
  if (category === "coffee") return servingSize === "Single" || servingSize === "Double";
  if (category === "alcohol-free" && servingSize === "Each") return true;
  // These are column headings. They do not establish a volume.
  if (servingSize === "S" || servingSize === "D") {
    return category === "gin" || category === "whisky" || category === "vodka" || category === "rum" ||
      category === "alcohol-free" || category === "other" || (category === "wine" && servingSize === "S");
  }
  if (category === "vodka") return servingSize === "1.5L" || servingSize === "3L";
  if (servingSize === "Prepackaged") return isTapBoardCategory(category);
  if (category === "wine") {
    if (servingSize === "L" || servingSize === "Small") return true;
    return servingSize === "Glass" || servingSize === "Bottle" ||
      servingSize === "Small glass" || servingSize === "Medium glass" || servingSize === "Large glass";
  }
  if (servingSize === "Can") return category === "soft-drink" || isTapBoardCategory(category);
  // A cider pack may have the same volume as a pint. It stays off the beer map.
  if (servingSize === "568ml") return category === "other";
  if (category === "soft-drink") {
    if (servingSize === "Mixer" || servingSize === "Half pint" || servingSize === "Pint" || servingSize === "Can or bottle") return true;
    return servingSize === "Glass" || servingSize === "Large" || servingSize === "Bottle" ||
      (typeof servingSize === "string" && /^(?:(?:25|200|250|300|330|500)ml|1\.5L|1\.75L|2L)$/.test(servingSize));
  }
  return isTapBoardCategory(category) && typeof servingSize === "string" && !isPintServingField(servingSize) &&
    /^(?:[12]\/3(?: pint)?|Bottle(?: or can)?|Pint can|(?:Half|½) pint|[1-9]\d{1,3}ml(?: (?:can|bottle|bottle or can))?)$/i.test(servingSize);
}

/** A later single-brand price does not replace an outlet's complete menu. */
export function isBranchBeerMenu(url: string | null, publisher?: unknown): boolean {
  if (!url) return false;
  if (/^https:\/\/chneau\.github\.io\/spooners\/\?venue=[1-9]\d*$/.test(url)) {
    return publisher === undefined || publisher === "Spooners";
  }
  return (publisher === undefined || publisher === "Pintchecker") &&
    /^https:\/\/pintchecker\.co\.uk\/venue\/[1-9]\d*$/.test(url);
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

type DirectoryDrink = { publisher?: unknown; sourceUrl?: unknown; servingSize?: unknown };

/** PinPint names drinks separately from its pint headline, without a measure. */
export function isUnmeasuredPinPint(row: DirectoryDrink): boolean {
  return row.publisher === "PinPint" && row.servingSize === "Not stated" && typeof row.sourceUrl === "string" &&
    /^https:\/\/pinpint\.io\/pint-prices\/pub\/[a-z0-9-]+-osm[nwr]\d+\/$/.test(row.sourceUrl);
}

/** A branch can have both a published bottle price and an estimated pint. */
export function isLondonPintFinderPrice(row: DirectoryDrink): boolean {
  return row.publisher === "London Pint Finder" && typeof row.sourceUrl === "string" &&
    /^https:\/\/londonpintfinder\.com\/pub\/[a-z0-9-]+-(?:node|way|relation)[1-9]\d*\/$/.test(row.sourceUrl);
}

/** A glass without a volume and a flight or paddle cannot price an individual serving. */
export function isMenuOnlyDirectoryDrink(row: DirectoryDrink, additional = false): boolean {
  if (isUnmeasuredPinPint(row)) return true;
  if (row.publisher === "Pintchecker" && typeof row.sourceUrl === "string" && isBranchBeerMenu(row.sourceUrl, row.publisher)) {
    return additional || row.servingSize === "Not stated";
  }
  if (!isLondonPintFinderPrice(row)) return false;
  const size = row.servingSize;
  return additional || size === "Not stated" || size === "Glass" || size === "Flight" || size === "Paddle";
}
