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

// "2 pints", "two-pint", "2pt", "4 pack", "jug", "half a litre". Counts stop at 12 and
// a closed-up "6X" is a name, so "Kronenbourg 1664 pint" and "Wadworth 6X pint" are pints.
const SEVERAL_OR_OTHER = /(?<![\w.])(?:(?:[2-9]|1[0-2]|two|three|four|five|six|eight|ten|twelve)(?:[\s-]*|\s+[x×]\s*)(?:pints?|pts?|packs?)|jugs?|pitchers?|half[\s-]*(?:a\s+)?(?:pts?|lit(?:re|er)s?))\b/i;
// Any part of a pint: "½pt", "2/3rds".
const PART_OF_PINT = /[¼½¾⅓⅔]|(?<![\d/])[1-3]\s*\/\s*[2-4](?![\d/])/;
// An optional count, an amount and its unit: "330ml", "2 x 568ml", "12 fl oz".
const STATED_VOLUME = /(?:(?<![\w.])(\d+)\s*[x×]\s*)?(?<![\d.])(\d*\.?\d+)[\s-]*((?:fl(?:uid)?\.?[\s-]*)?(?:oz|ounces?)|ml|millilit(?:re|er)s?|cl|centilit(?:re|er)s?|l|lit(?:re|er)s?)\b/gi;
/** One imperial pint in each unit a label can state. */
const PINT_IN_UNIT = [[20, /o(?:z|unces?)$/i], [568, /^m/i], [56.8, /^c/i], [0.568, /^l/i]];

export function isComparablePintServing({ measure, cheapestPint } = {}) {
  if (measure != null && measure !== "pint") return false;
  if (typeof cheapestPint === "string") {
    if (isNonDrinkMenuItem(cheapestPint)) return false;
    if (measureNamedInDrinkText(cheapestPint) !== null) return false;
    if (/\b(?:bottles?|bottled|cans?|canned)\b/i.test(cheapestPint)) return false;
    if (SEVERAL_OR_OTHER.test(cheapestPint) || PART_OF_PINT.test(cheapestPint)) return false;
    for (const [, count, amount, unit] of cheapestPint.matchAll(STATED_VOLUME)) {
      const [pintAmount] = PINT_IN_UNIT.find(([, names]) => names.test(unit));
      if (Number(count ?? 1) !== 1 || Number(amount) !== pintAmount) return false;
    }
  }
  return true;
}

/** True when a source's own serving field states a pint: "pint" or 568 ml, in any case. */
export function isPintServingField(serving) {
  return typeof serving === "string" && /^(?:pint|568 ?ml)$/i.test(serving.trim().replace(/\s+/g, " "));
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
