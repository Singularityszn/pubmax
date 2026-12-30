import { isComparablePintServing, isPintServingField, labelStatesPint } from "./comparablePint.mjs";
import { namesServingVessel } from "./drinkMeasureText.mjs";
import { isPrintedPintSize } from "./priceRowEligibility.mjs";
import { previousServingMatches } from "./previousServingMatches.ts";

const PACKAGED = /\b(?:packaged|multi[\s\p{Pd}]*packs?)\b/iu;
const BOTTLE_ALIAS = /\b(?:long[\s\p{Pd}]*necks?|stubby|stubbies)\b/iu;
const IRISH_DRAUGHT = /\b(?:draughts?|drafts?|taps?|casks?|kegs?)\b/i;

function irishContainer(text: unknown) {
  if (typeof text !== "string") return null;
  const bottle = BOTTLE_ALIAS.test(text) || /\b(?:bottles?|bottled|btls?|splits?)\b/i.test(text);
  const can = /\b(?:cans?|canned|tins?)\b/i.test(text);
  if ((bottle && can) || PACKAGED.test(text)) return "bottle or can";
  return bottle ? "bottle" : can ? "can" : null;
}

function absentSize(value: string) {
  return !value || /^(unknown|size not stated|not (?:stated|specified))$/i.test(value) ||
    (isPintServingField(value) && !isPrintedPintSize(value));
}

function explicitlyUnmeasured(row: Record<string, unknown>, size: string, original: string) {
  // Older imports used "unknown" for unresolved columns too. A source or a stated absence can resolve them.
  return row.originalServing === null || (typeof row.originalServing === "string" && absentSize(original)) ||
    (size.length > 0 && size.toLowerCase() !== "unknown" && absentSize(size)) ||
    (isPintServingField(row.package) && !isPrintedPintSize(row.package) && !isPrintedPintSize(size));
}

// A volume and a vessel can be printed in different columns. Retain both
// when they refer to the same item. Never join two different measurements.
function itemMeasure(original: string, pack: string, size: string) {
  const metric = /^\d+(?:[.,]\d+)?\s*(?:ml|cl|l|millilitres?|centilitres?|litres?)$/i;
  const vessel = /^(?:glass|bottle|can|tin|shot|cup|pot|snipe)$/i;
  const parts = [original, pack, size].filter((s) => !absentSize(s));
  const quantity = (s: string) => metric.test(s) || isPrintedPintSize(s);
  const amount = parts.find(quantity);
  const container = parts.find((s) => vessel.test(s));
  if (!amount || !container || !parts.every((s) => container.toLowerCase() === s.toLowerCase() ||
      (quantity(s) && previousServingMatches(amount, s) && previousServingMatches(s, amount)))) return;
  return `${amount} (${container})`;
}

/** Resolve the visible unit independently from the unit a rating was recorded against. */
export function irishServing(row: Record<string, unknown>, pintProduct: boolean) {
  const size = typeof row.servingSize === "string" ? row.servingSize.trim() : "";
  const previous = row.category === "beer" && (!size || size.toLowerCase() === "unknown") ? "Size not stated" : size;
  const original = typeof row.originalServing === "string" ? row.originalServing.trim() : "";
  const flagged = row.assumedPint === true || row.sizeBasis === "user-default-pint";
  const missing = explicitlyUnmeasured(row, size, original);
  const pack = typeof row.package === "string" ? row.package.trim() : "";
  // An inferred pint is not a volume printed on a bottle or can.
  const replacesPint = missing || flagged || /^glass$/i.test(original) || (/\d/.test(original) && !isPrintedPintSize(original));
  const measured = itemMeasure(original, pack, replacesPint && isPrintedPintSize(size) ? "" : size);
  if (measured) return ratedServing(measured, previous);
  // A menu-only restriction can be the only evidence that a measure was left open.
  if (row.menuOnly === true && absentSize(original) && absentSize(pack) && absentSize(size)) {
    return ratedServing("Not stated", previous);
  }
  if (!pintProduct) return otherIrishServing(original, pack, size, previous);
  return beerServing(row, { original, pack, size, previous, missing, flagged });
}

function otherIrishServing(original: string, pack: string, size: string, previous: string) {
  // Spirits, wines and soft drinks have no pint default. Keep their
  // recorded quantities without changing the spelling of a legacy label.
  for (const unit of [original, pack]) {
    if (absentSize(unit)) continue;
    if (absentSize(size) || (/\d/.test(unit) && !/\d/.test(size))) return ratedServing(unit, previous);
    if (/\d/.test(unit) && previousServingMatches(size, unit) && !previousServingMatches(unit, size)) {
      return ratedServing(unit, previous);
    }
  }
  return { servingSize: previous };
}

// The Knights Bar draught list uses “Can” in the beer name. It gives no size.
function isKnightsDraught(row: Record<string, unknown>) {
  return row.venueId === "venue-ie-n12178058608" && row.host === "clontarfcastle.ie" &&
    row.sourceUrl === "https://clontarfcastle.ie/dining/knights-bar" && row.observedAt === "2026-12-29" &&
    row.category === "beer" && row.drinkLabel === "Hope - Pass If You Can" && row.priceEur === 8.5 &&
    row.servingSize === "Pint" && row.assumedPint === true && row.originalServing === null &&
    row.sizeBasis === "user-default-pint" && row.country === "IE" && row.currency === "EUR" &&
    row.sourceSection === undefined && row.sourceOutlet === undefined && row.package === undefined &&
    row.menuOnly === undefined && row.priceColumn === undefined;
}

function beerServing(row: Record<string, unknown>, units: {
  original: string; pack: string; size: string; previous: string; missing: boolean; flagged: boolean;
}) {
  const { original, pack, size, previous, missing, flagged } = units;
  const container = packagedServing(row);
  const unit = !absentSize(original) ? original : size;
  // Resolve the item itself before consulting a heading. Prefer “330 ml bottle”
  // over “Bottle” or a matching “33cl”, without discarding a different printed size.
  if (container && /\d/.test(container) && previousServingMatches(unit, container)) {
    return ratedServing(container, previous);
  }
  if (!absentSize(original) && !isPrintedPintSize(original)) {
    // A bare printed volume can confirm a more specific stored vessel.
    if (previousServingMatches(original, size) && !previousServingMatches(size, original)) {
      return { servingSize: previous };
    }
    return ratedServing(original, previous);
  }
  if (!isPrintedPintSize(size) && !absentSize(size)) return { servingSize: previous };
  const stated = isPrintedPintSize(original) ? original : isPrintedPintSize(pack) ? pack :
    !missing && !flagged && isPrintedPintSize(size) ? size : "";
  if (container && container !== "mixed") {
    // An exact package description wins over a generic pint column.
    const generic = /^(?:bottles?|bottled|btls?|cans?|canned|tins?|bottle or can)$/i.test(container);
    return ratedServing(stated && generic ? `${stated} (${container})` : container, previous);
  }
  if (stated) return ratedServing(stated, previous);
  if (!container && typeof row.sourceSection === "string" && /\bglass(?:es)?\b/i.test(row.sourceSection)) {
    const mixed = /\bpints?\b/i.test(row.sourceSection);
    return ratedServing(mixed ? "Size not stated" : "Glass", previous);
  }
  if (container === "mixed" || (!flagged && original.toLowerCase() === "unknown")) {
    return ratedServing("Size not stated", previous);
  }
  if (!missing && !flagged) return { servingSize: previous };
  if (isKnightsDraught(row)) return { servingSize: "Pint", assumedPint: true as const };
  if (!isComparablePintServing({ cheapestPint: row.drinkLabel })) return ratedServing("Size not stated", previous);
  return { ...ratedServing("Pint", previous), assumedPint: true as const };
}

function ratedServing(servingSize: string, previous: string) {
  return servingSize.toLowerCase() === previous.toLowerCase() || (previous && !previousServingMatches(previous, servingSize))
    ? { servingSize }
    : { servingSize, pintRatingSize: previous || null };
}

function packagedServing(row: Record<string, unknown>) {
  const section = typeof row.sourceSection === "string" ? row.sourceSection : "";
  const item = typeof row.package === "string" ? row.package.trim() : "";
  const own = irishContainer(item);
  const group = irishContainer(section);
  if (own && !IRISH_DRAUGHT.test(item)) return item;
  // Keep specific containers, such as Long Neck, ahead of generic headings.
  if (!own && !absentSize(item) && !isPrintedPintSize(item)) return item;
  // A pint is a volume. It cannot turn a bottled section into tap beer.
  if (group && !IRISH_DRAUGHT.test(section)) return group;
  if (own) return "mixed";
  if (!group || (isPintServingField(item) && !isPrintedPintSize(item))) return null;
  // In a mixed section, use the item's printed dispense method. A null
  // original means the source had no such evidence, even if the stored
  // serving has a generic tap descriptor or a default pint.
  const printed = row.originalServing === undefined ? row.servingSize : row.originalServing;
  if (isPintServingField(printed) && !isPrintedPintSize(printed)) return null;
  return "mixed";
}

// The batch and the reader must check the same unit that would reach the pin.
// A bottle heading can agree with a bottled item, or contradict a pint in a glass.
export function conflictingIrishPint(row: Record<string, unknown>) {
  if (row.category !== "beer" || row.menuOnly || row.priceColumn !== undefined) return false;
  const label = typeof row.drinkLabel === "string" ? row.drinkLabel : "";
  const section = typeof row.sourceSection === "string" ? row.sourceSection : "";
  const packaged = irishContainer(section) !== null && !IRISH_DRAUGHT.test(section);
  const vesselText = label.replace(/\bbanana[\s\p{Pd}]+split\b/giu, " ");
  const packagedItem = packaged || PACKAGED.test(label) || BOTTLE_ALIAS.test(label) ||
    namesServingVessel(vesselText, /\b(?:splits?|nips?)\b/gi);
  if (!packagedItem && !namesServingVessel(label, /\bglass(?:es)?\b/gi)) return false;
  // If the label already rules out a pint, retain its price on the menu.
  if (!isComparablePintServing({ cheapestPint: label })) return false;
  const serving = irishServing(row, true);
  if (!isPrintedPintSize(serving.servingSize)) return isPintServingField(serving.servingSize);
  return packagedItem || ("assumedPint" in serving && !labelStatesPint(label));
}
