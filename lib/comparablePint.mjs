import { measureNamedInDrinkText } from "./drinkMeasureText.mjs";
import { isNonDrinkMenuItem } from "./nonDrinkMenuItem.mjs";

const londonDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });

/** A positive pint price with a source. Its date only orders prices and never refuses one. */
export function comparablePint({ cheapestPrice, priceSource, anchorLabel, measure, cheapestPint } = {}) {
  if (typeof cheapestPrice !== "number" || !Number.isFinite(cheapestPrice) || cheapestPrice <= 0) return null;
  if (typeof priceSource !== "string" || !priceSource.trim()) return null;
  if (anchorLabel != null && (typeof anchorLabel !== "string" || anchorLabel.trim())) return null;
  return isComparablePintServing({ measure, cheapestPint }) ? cheapestPrice : null;
}

// "2 pints", "2x pint", "two-pint", "1.5 pint", "4 pack". Counts stop at 12, so "Kronenbourg 1664 pint" is a pint.
const SEVERAL = /(?<![\w.£])(?:[2-9]|1[0-2]|\d*\.\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]*(?:[x×]\s*)?(?:1\s*)?(?:pints?|pts?|packs?|pks?)\b/i;
// "pint x 2", "568ml x 2".
const TIMES = /(?:pints?|pts?|mls?|cl|oz|ounces?|l|ltrs?|lit(?:re|er)s?)\s*[x×]\s*(?:[2-9]|\d{2})/i;
// Another vessel or size by name. "Half" counts only beside a size or a strength, because breweries use the word. "Tin Man" is a cask ale.
const OTHER_SERVING = /\b(?:bottles?|bottled|btls?|cans?|canned|tins?(?!\s+man\b)|jugs?|pitchers?|quarts?|(?:half|quarter)[\s-]*(?:a\s+)?(?:pints?|pts?|lit(?:re|er)s?)|half[\s,-]+\d|(?:beer|tasting) flight|flight of)\b|\bflight\W*$/i;
/** Wadworth 6X is a beer, not six of something. A lowercase "6x" needs the brewery beside it: "Peroni 6x pint" is six. */
const withoutNumberedName = (text) => text.replace(/\bwadworth(?:['’]?s)?\s+6x\b/gi, "").replace(/\b6X\b/g, "");
// Any part of a pint: "½pt", "2/3rds".
const PART_OF_PINT = /[¼½¾⅓⅔]|(?<![\d/])[1-3]\s*\/\s*[2-4](?![\d/])/;
// An optional count, an amount and its unit: "330ml", "2 x 568ml", "12 fl oz".
const STATED_VOLUME = /(?:(?<![\w.])(\d+)\s*[x×]\s*)?(?<![\d.])(\d*\.?\d+)[\s-]*((?:fl(?:uid)?\.?[\s-]*)?(?:oz|ounces?)|mls?|millilit(?:re|er)s?|cls?|centilit(?:re|er)s?|l|ltrs?|lit(?:re|er)s?)\b/gi;
/** One imperial pint in each unit a label can state. */
const PINT_IN_UNIT = [[20, /o(?:z|unces?)$/i], [568, /^m/i], [56.8, /^c/i], [0.568, /^l/i]];

// These full product names appear under cask or keg on priced tap boards.
// "Old Tom" can also be a gin. "Bottle" and "Cans" are part of two beer
// names. Only trust the exact name beside a separately stated pint.
const BOARD_BEERS = new Set([
  "robinsons old tom", "twisted barrel festive juice", "bluntrock heathen juice",
  "bluntrock pagan juice", "vault city year 4 - tdh hard lemonade",
  "ossett lab rat: fizzy cherry cola bottle", "crafty devil puns brings cans",
  "vocation hop, skip & juice",
  "brew york juice forsyth", "titanic plum porter grande reserve port infused",
]);

export function isBoardBeerPint(label, serving) {
  return typeof label === "string" && typeof serving === "string" &&
    /^(?:pint|(?:1 *)?pt|568 *ml)$/i.test(serving.trim()) && BOARD_BEERS.has(label.trim().toLowerCase());
}

export function isComparablePintServing({ measure, cheapestPint } = {}) {
  if (measure != null && measure !== "pint") return false;
  if (typeof cheapestPint === "string") {
    if (isBoardBeerPint(cheapestPint, measure)) return true;
    if (isNonDrinkMenuItem(cheapestPint)) return false;
    if (measureNamedInDrinkText(cheapestPint) !== null) return false;
    const stated = withoutNumberedName(cheapestPint);
    if ([SEVERAL, TIMES, OTHER_SERVING, PART_OF_PINT].some((pattern) => pattern.test(stated))) return false;
    for (const [, count, amount, unit] of stated.matchAll(STATED_VOLUME)) {
      const [pintAmount] = PINT_IN_UNIT.find(([, names]) => names.test(unit));
      if (Number(count ?? 1) !== 1 || Number(amount) !== pintAmount) return false;
    }
  }
  return true;
}

// A serving field that names only how a beer is poured, such as "Draught", "On tap" or "House Cask", names no measure.
const DISPENSE_WORD = /^(?:draughts?|drafts?|taps?|casks?|kegs?)$/;
const DISPENSE_QUALIFIER = /^(?:on|house|real|craft|beers?|ales?|lagers?|and)$/;

function namesOnlyDispense(serving) {
  const words = serving.toLowerCase().split(/[\s&/+,]+/).filter(Boolean);
  return words.some((word) => DISPENSE_WORD.test(word))
    && words.every((word) => DISPENSE_WORD.test(word) || DISPENSE_QUALIFIER.test(word));
}

/** True when a source's own serving field states a pint ("pint" or 568 ml) or states no measure at all ("Draught"). */
export function isPintServingField(serving) {
  if (typeof serving !== "string") return false;
  const value = serving.trim().replace(/\s+/g, " ");
  return /^(?:pint|568 ?ml)$/i.test(value) || namesOnlyDispense(value);
}

export function pintObservationTime(priceObservedAt, now = Date.now()) {
  if (!Number.isFinite(now)) return null;
  if (typeof priceObservedAt !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T.*(?:[Zz]|[+-]\d{2}:?\d{2}))?$/.exec(priceObservedAt);
  if (!match) return null;
  const day = match[1];
  const stamp = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day) return null;
  const today = londonDay.format(new Date(now));
  if (day > today) return null;
  const instant = Date.parse(priceObservedAt);
  if (!Number.isFinite(instant) || (priceObservedAt.length > 10 && instant > now)) return null;
  return instant;
}
