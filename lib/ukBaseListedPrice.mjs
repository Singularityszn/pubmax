import { PINT_PRICE_BAND_GBP } from "./priceRowEligibility.mjs";

// The producer adds a third field only after checking a published full pint.
// Old two-field amounts below the band have no serving evidence.
export function encodeUkBaseListedPint(pence, observedAt) {
  return pence < PINT_PRICE_BAND_GBP.minGbp * 100 ? [pence, observedAt, "pint"] : [pence, observedAt];
}

export function isUkBaseListedPint(value) {
  if (!Array.isArray(value)) return false;
  const [pence, observedAt, serving] = value;
  if (!Number.isInteger(pence) || pence <= 0 || pence > PINT_PRICE_BAND_GBP.maxGbp * 100 ||
      typeof observedAt !== "string") return false;
  if (pence < PINT_PRICE_BAND_GBP.minGbp * 100) return value.length === 3 && serving === "pint";
  return value.length === 2;
}

export function ukBaseListedPintsMatchShard(pints, rows) {
  if (!pints || typeof pints !== "object" || Array.isArray(pints)) return false;
  const refs = new Set(rows.flatMap((row) => Array.isArray(row) ? [row[0]] : []));
  return Object.entries(pints).every(([ref, value]) => refs.has(ref) && isUkBaseListedPint(value));
}
