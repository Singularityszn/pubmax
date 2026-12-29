import { isMenuOnlyWineServing } from "@/lib/bundleDrinkFields";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { isCiderLabel } from "@/lib/beerPintServing";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";

/** A rotating tap board lists individual drinks in these menu categories. */
export function isTapBoardCategory(category: unknown): boolean {
  return category === "beer" || category === "other" || category === "alcohol-free";
}

// Keep each measure as printed. A shared jug has one total price, and
// neither "Std" nor "Large" tells us how many millilitres the bar pours.
const spiritMeasures = ["S", "D", "Std", "Large", "Single", "Double", "50ml"] as const;
const menuSizes = new Map<string, readonly string[]>([
  ["beer", ["Schooner", "Stein", "Pitcher", "5 litre mini keg", "2pt pitcher", "4 pint pitcher", "4 pints", "6 pints"]],
  ["other", ["Pint (assumed)", "Schooner", "Stein", "2pt pitcher", "4 pint pitcher", "568ml", "Pot", ...spiritMeasures]],
  ["cocktail", ["Half serve", "Sharing serve", "Carafe", "Carafe, serves 4", "Std", "Glass", "Jug", "Pitcher"]],
  ["shot", ["Shot", "Shooter", "6 shots"]],
  ["coffee", ["Single", "Double", "Small", "Regular", "Large", "For 1", "For 2"]],
  ["wine", [
    "S", "L", "Small", "Medium", "Large", "Glass", "Bottle", "Small glass", "Medium glass", "Large glass",
    "200ml bottle", "750ml bottle", "Quarter bottle", "Half bottle", "Magnum", "Jereboam", "75cl Bottle",
    "20cl", "37.5cl", "50cl", "75cl", "75ml", "100ml", "1 litre",
    "3 x 100ml, one category per person", "Single serve bottle", "Single serve", "187ml", "200ml",
    "375ml carafe", "375ml bottle", "37.5cl bottle", "50cl bottle", "75cl bottle", "1.5L bottle",
  ]],
  ["alcohol-free", ["Pint (assumed)", "Each", "S", "D", "Gin & tonic", "Mocktail", "Goblet", "4 pint pitcher"]],
  ["gin", [...spiritMeasures, "Gin & tonic"]],
  ["whisky", [...spiritMeasures, "Flight of 3"]],
  ["rum", spiritMeasures],
  ["vodka", [...spiritMeasures, "1.5L", "1.75l", "3L", "Magnum"]],
  ["soft-drink", [
    "Can", "Mixer", "Half pint", "Pint", "Can or bottle", "Glass", "Small", "Medium", "Large", "Bottle",
    "8oz", "16oz", "22oz", "Splash", "Dash",
  ]],
]);

/** A menu can retain an unspecified pour, a package or a fractional serving
 * without supplying a price for a draught pint or a standard wine measure. */
export function isOperatorMenuOnlyServing(category: unknown, servingSize: unknown): boolean {
  if (servingSize === "Not stated") return true;
  if (servingSize === "250 (unit not stated)") return category === "wine";
  if (servingSize === "125 (unit not stated)" || servingSize === "175 (unit not stated)") {
    return category === "wine" || category === "alcohol-free";
  }
  if (typeof category !== "string" || typeof servingSize !== "string") return false;
  if (menuSizes.get(category)?.includes(servingSize)) return true;
  if (servingSize === "Prepackaged" || servingSize === "Can") return isTapBoardCategory(category);
  if (servingSize === "568ml") return false;
  if (category === "soft-drink") return /^(?:(?:25|200|250|275|300|330|350|500|750)ml|1\.5L|1\.75L|2L)$/.test(servingSize);
  return isTapBoardCategory(category) && !isPintServingField(servingSize) &&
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

/** Supplemental photo prices are menu entries only, even if a pub already has a dated price. */
export function isChesterMenuPrice(row: DirectoryDrink): boolean {
  return row.publisher === "Out In Chester" && typeof row.sourceUrl === "string" &&
    /^https:\/\/outinchester\.com\/venues\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.sourceUrl);
}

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

/** Only named London menus can supply Centmap's regular drink prices. */
export function isCentmapMenu(row: DirectoryDrink): boolean {
  return row.publisher === "Centmap" && typeof row.sourceUrl === "string" &&
    /^https:\/\/centmap\.app\/london\/bars\/[a-z0-9-]+-[a-f0-9]{8}$/.test(row.sourceUrl);
}

/** These directory listings can be read as menu entries without pricing a comparable serving. */
export function hasValidDirectoryRestriction(row: Record<string, unknown>): boolean {
  const hasSize = typeof row.servingSize === "string" && row.servingSize.trim().length > 0;
  if (isNamedDirectoryPint(row) || isUnmeasuredPinPint(row)) return true;
  if (isCentmapMenu(row)) {
    return (row.category === "beer" || row.category === "other") &&
      (row.servingSize === "Pint" || row.servingSize === "Half pint" || row.servingSize === "Bottle" || row.servingSize === "Can");
  }
  if (isLondonPintFinderPrice(row) || isChesterMenuPrice(row)) return hasSize;
  if (row.publisher === "Spooners" || row.publisher === "Pintchecker") {
    const unmeasured = row.publisher === "Pintchecker" && row.servingSize === "Not stated";
    return (isTapBoardCategory(row.category) || unmeasured) && hasSize &&
      typeof row.sourceUrl === "string" && isBranchBeerMenu(row.sourceUrl, row.publisher);
  }
  if (row.publisher === "Guinness Index") {
    return row.category === "beer" && row.drinkLabel === "Guinness" && row.servingSize === "Pint" &&
      row.sourceUrl === "https://spoons.jackburgess.co.uk/";
  }
  if (row.publisher === "Pint Prices") {
    const unmeasured = (row.category === "soft-drink" || row.category === "other") && row.servingSize === "Not stated";
    return (row.category === "beer" || unmeasured) && typeof row.sourceUrl === "string" &&
      /^https:\/\/www\.pint-prices\.com\/pub\/[^/?#]+\/[^/?#]+\/?$/.test(row.sourceUrl);
  }
  return row.publisher === "PubWatch UK" && row.category === "wine" && isMenuOnlyWineServing(row.servingSize);
}

/** A glass without a volume and a flight or paddle cannot price an individual serving. */
export function isMenuOnlyDirectoryDrink(row: DirectoryDrink, additional = false): boolean {
  if (isUnmeasuredPinPint(row)) return true;
  if (isCentmapMenu(row)) return additional || row.servingSize !== "Pint";
  if (isChesterMenuPrice(row)) return additional || row.servingSize === "Pint (assumed)";
  if (row.publisher === "Pintchecker" && typeof row.sourceUrl === "string" && isBranchBeerMenu(row.sourceUrl, row.publisher)) {
    return additional || row.servingSize === "Not stated";
  }
  if (!isLondonPintFinderPrice(row)) return false;
  const size = row.servingSize;
  return additional || size === "Not stated" || size === "Glass" || size === "Flight" || size === "Paddle";
}
