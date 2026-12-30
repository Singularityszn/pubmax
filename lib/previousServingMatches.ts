import { isPintServingField } from "./comparablePint.mjs";
import { isPrintedPintSize } from "./priceRowEligibility.mjs";

function metricServing(value: string) {
  const text = value.toLowerCase().replace(/[\s()[\]]/g, "").replace(",", ".");
  const pint = /^(bottle|can|tin|glass)?1?(?:pint|pt)(bottle|can|tin|glass)?$/.exec(text);
  if (pint && !(pint[1] && pint[2])) return { amount: 568 * 10_000, vessel: pint[1] ?? pint[2] };
  const match = /^(bottle|can|tin|glass|shot|cup|pot|snipe)?(\d{0,4}(?:\.\d{1,4})?)(ml|cl|l|millilitres?|centilitres?|litres?)(bottle|can|tin|glass|shot|cup|pot|snipe)?$/.exec(text);
  if (!match?.[2] || (match[1] && match[4])) return null;
  const unit = match[3]![0];
  const factor = unit === "m" ? 1 : unit === "c" ? 10 : 1000;
  const amount = Math.round(Number(match[2]) * factor * 10_000);
  return amount > 0 ? { amount, vessel: match[1] ?? match[4] } : null;
}

/** Keep a rating on a clarified serving, without moving a measured serving to another volume. */
export function previousServingMatches(previous: string, serving: string) {
  if (isPrintedPintSize(previous) || isPintServingField(previous) ||
      /^(unknown|size not stated|not (?:stated|specified))$/i.test(previous)) return true;
  const before = previous.toLowerCase().replace(/\s+/g, "");
  const after = serving.toLowerCase().replace(/\s+/g, "");
  const packaged = /^(?:bottles?(?:and|or|&|\/)cans?|cans?(?:and|or|&|\/)bottles?)$/;
  if (packaged.test(before)) return packaged.test(after);
  if (/^half(?:pint)?$/.test(before)) return /^(?:half|1\/2|½)(?:pint)?$/.test(after);
  const next = metricServing(serving);
  if (/^(bottle|can|tin|glass|shot|cup|pot|snipe)$/.test(before)) return next?.vessel === before;
  const prior = metricServing(previous);
  return !!prior && !!next && prior.amount === next.amount && (!prior.vessel || prior.vessel === next.vessel);
}
