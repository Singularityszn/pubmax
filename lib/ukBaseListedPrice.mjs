import { pintObservationTime } from "./comparablePint.mjs";
import { PINT_PRICE_BAND_GBP } from "./priceRowEligibility.mjs";

export function isUkBaseListedPint(value) {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [pence, observedAt] = value;
  return Number.isInteger(pence) && pence >= PINT_PRICE_BAND_GBP.minGbp * 100 &&
    pence <= PINT_PRICE_BAND_GBP.maxGbp * 100 && typeof observedAt === "string" &&
    pintObservationTime(observedAt, Date.parse(observedAt)) !== null;
}

export function ukBaseListedPintsMatchShard(pints, rows) {
  if (!pints || typeof pints !== "object" || Array.isArray(pints)) return false;
  const refs = new Set(rows.flatMap((row) => Array.isArray(row) && row[1] ? [row[0]] : []));
  return Object.entries(pints).every(([ref, value]) => refs.has(ref) && isUkBaseListedPint(value));
}
