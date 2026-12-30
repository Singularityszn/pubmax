// BROWSER-SAFE LEAF. What a supplier's pack holds and what one serving of it costs.
//
// Every figure carries its unit in its name. A cost is in pence without VAT.
// A volume is in millilitres.
//
// A SERVING IS NEVER SCALED INTO ANOTHER (lib/drinkMeasure.ts). A cost is worked
// out for the serving the drink is sold in. A bottle or a can never gives the
// cost of a pint or a half, and a keg never gives the cost of a bottle.

import { measureFromServingSize } from "@/lib/drinkMeasure";

const PINT_ML = 568;
const HALF_PINT_ML = PINT_ML / 2;
/** Eight pints, so an 11 gallon keg holds 88 pints. */
const GALLON_ML = 8 * PINT_ML;
/** The spirit singles a pub may pour: 25 or 35 ml in the UK, 35.5 ml in Ireland. A double is two. */
export const SPIRIT_MEASURES_ML = [25, 35, 35.5] as const;
export type SpiritMeasureMl = (typeof SPIRIT_MEASURES_ML)[number];

export function isSpiritMeasureMl(value: unknown): value is SpiritMeasureMl {
  return SPIRIT_MEASURES_ML.some((ml) => ml === value);
}

/** Beer lost to line cleaning, the first pour and the last of the keg. */
export const DEFAULT_DRAUGHT_LOSS_PERCENT = 5;
export const MAX_DRAUGHT_LOSS_PERCENT = 25;

const SMALLEST_UNIT_ML = 20;
const LARGEST_UNIT_ML = 250_000;
/** A single container this big is poured, not handed over the bar. */
const DRAUGHT_FROM_ML = 9_000;
const CASK_GALLONS: Record<string, number> = { pin: 4.5, firkin: 9, kilderkin: 18 };
const UNIT_ML: Record<string, number> = { ml: 1, cl: 10, l: 1000, ltr: 1000, litre: 1000, liter: 1000, gal: GALLON_ML, gallon: GALLON_ML };

export type Pack = {
  /** Containers in the pack: 24 for "24 x 330 ml", 1 for a keg. */
  units: number;
  unitMl: number;
  /** Poured through a line, so some of it is lost. */
  draught: boolean;
};

/** What a drink is sold as: a measure of draught beer, a volume, or one whole bottle or can. */
export type Serving = { kind: "pint" | "half" | "third" | "twoThirds" | "volume"; ml: number } | { kind: "unit" };

const BAG_IN_BOX = /\b(bag in box|bib)\b/;
const packText = (words: string) => words.trim().toLowerCase().replace(/×/g, "x").replace(/\s+/g, " ");
const CASK = /^(pin|firkin|kilderkin)\b/;
const VOLUME = "ml|cl|ltr|litres?|liters?|l|gallons?|gal";
const SIZED = new RegExp(`^(?:(\\d{1,3}) ?x ?)?(\\d{1,3}(?:\\.\\d{1,2})?) ?(${VOLUME})\\b(?: ?x ?(\\d{1,3}))?`);
const COUNT_SUFFIX = new RegExp(`^(?:[.,]\\d|\\s*%|\\s*abv\\b|\\s*(?:${VOLUME})\\b)`);
const SIZE_OR_STRENGTH = new RegExp(`\\d+(?:\\.\\d+)? ?(?:(?:${VOLUME})\\b|%)`, "g");

/**
 * An explicit count, null for none, or ambiguous when a pack writes a number that `packFromWords` does not read: "330ml bottle x 24", "330ml bottle (24)", "24 x 330ml x 2".
 * That number may be a count, so the pack's count is not known. A second size or a strength is no count: "firkin 9 gal", "70cl bottle 40%".
 */
export function sheetPackCount(words: string): number | null | "ambiguous" {
  const text = packText(words);
  const read = SIZED.exec(text);
  const tail = text.slice(read?.[0].length ?? CASK.exec(text)?.[0].length ?? 0);
  if (read?.[4] && (read[1] || COUNT_SUFFIX.test(tail))) return "ambiguous";
  if (/\d/.test(tail.replace(SIZE_OR_STRENGTH, ""))) return "ambiguous";
  const count = read?.[1] ?? read?.[4];
  return count === undefined ? null : Number(count);
}

/**
 * Read a pack as an invoice writes it: "11 gal keg", "50 L keg", "70 cl bottle", "24 x 330 ml". Null when it names no size.
 * A bag in box is null too: it may hold a syrup that is mixed with water, so its size does not say how many drinks it gives.
 */
export function packFromWords(words: string): Pack | null {
  const text = packText(words);
  return BAG_IN_BOX.test(text) ? null : sizedPack(text);
}

function sizedPack(text: string): Pack | null {
  const cask = CASK.exec(text);
  if (cask) return { units: 1, unitMl: CASK_GALLONS[cask[1]!]! * GALLON_ML, draught: true };
  const read = SIZED.exec(text);
  if (!read) return null;
  const units = Number(read[1] ?? read[4] ?? 1);
  const unitMl = Math.round(Number(read[2]) * UNIT_ML[read[3]!.replace(/s$/, "")]!);
  if (units < 1 || unitMl < SMALLEST_UNIT_ML || unitMl > LARGEST_UNIT_ML) return null;
  const draught = /\b(keg|cask|barrel)\b/.test(text) || read[3]!.startsWith("gal") || (units === 1 && unitMl >= DRAUGHT_FROM_ML);
  return { units, unitMl, draught };
}

/** The serving a drink row names after its last comma ("Guinness, pint"). Null when it names no size we can measure. A single is the pub's own spirit measure. */
export function servingFromField(field: string, spiritMeasureMl: SpiritMeasureMl): Serving | null {
  const tail = field.slice(field.lastIndexOf(",") + 1).trim().toLowerCase();
  const ml = /^(\d{2,4}(?:\.\d)?) ?ml\b/.exec(tail);
  if (ml) return { kind: "volume", ml: Number(ml[1]) };
  if (tail === "can") return { kind: "unit" };
  // The other two measures a pub may pour draught beer in. A schooner is two thirds of a pint.
  if (/^(third|third pint|1\/3 pint)$/.test(tail)) return { kind: "third", ml: PINT_ML / 3 };
  if (/^(two[ -]thirds|two[ -]thirds pint|2\/3 pint|schooner)$/.test(tail)) return { kind: "twoThirds", ml: (2 * PINT_ML) / 3 };
  switch (measureFromServingSize(tail)) {
    case "pint": return { kind: "pint", ml: PINT_ML };
    case "half": return { kind: "half", ml: HALF_PINT_ML };
    case "single": return { kind: "volume", ml: spiritMeasureMl };
    case "double": return { kind: "volume", ml: 2 * spiritMeasureMl };
    case "bottle": return { kind: "unit" };
    default: return null;
  }
}

/** Whole servings one pack gives after the draught loss: 88 pints from an 11 gallon keg at no loss, 28 singles from a 70 cl bottle. */
export function servingsFromPack(pack: Pack, serving: Serving, draughtLossPercent: number): number | null {
  const one = servingCostPence(1, pack, serving, draughtLossPercent);
  return one === null ? null : Math.floor(1 / one + 1e-9);
}

/**
 * What `ml` poured from this pack costs, in pence without VAT: one ingredient of a mixed drink. The pub wrote the
 * millilitres down itself, so a keg or a cask gives any measure here, less the draught loss: half a pint of lager
 * in a shandy is a real pour. Null when the measure is larger than the bottle it comes from.
 */
export function ingredientCostPence(packCostPence: number, pack: Pack, ml: number, draughtLossPercent: number): number | null {
  if (pack.draught) return (packCostPence * ml) / ((pack.units * pack.unitMl * (100 - draughtLossPercent)) / 100);
  return ml > pack.unitMl ? null : (packCostPence * ml) / (pack.units * pack.unitMl);
}

/**
 * What one serving costs, in pence without VAT. Null when this pack cannot
 * give this serving: a bottle asked for a pint, a keg asked for a bottle or for
 * a measure such as "330ml" (a keg or cask gives a pint, a half, a third and
 * two thirds only), or a measure larger than the bottle it comes from.
 */
export function servingCostPence(packCostPence: number, pack: Pack, serving: Serving, draughtLossPercent: number): number | null {
  if (serving.kind === "unit") return pack.draught ? null : packCostPence / pack.units;
  if (pack.draught === (serving.kind === "volume")) return null;
  return ingredientCostPence(packCostPence, pack, serving.ml, draughtLossPercent);
}

/**
 * The share of one pack that one pour takes out of the pub's stock: 1/88 of an 11 gallon keg for a pint. `pour` is the
 * serving a drink is sold in, or the millilitres the pub wrote down for one ingredient. NO DRAUGHT LOSS IS IN IT: stock
 * leaves by what was poured, and the loss is what the pub's next count shows. The cost of a pack that costs 1 is its
 * share, so the rules above stay the only ones.
 *
 * A BAG IN BOX GIVES A MEASURE IN MILLILITRES AND NOTHING ELSE. Wine leaves it as it went in. A pint or a half from a
 * box is a syrup mixed with water, and its size does not say how much of the box that took. Null when the pack cannot
 * give the pour.
 */
export function packShare(packWords: string, pour: Serving | number): number | null {
  return packPortion(packWords, pour)?.packs ?? null;
}

/** Thirtieths of a millilitre represent both tenths of a ml and thirds of
 * a pint exactly. Keep the two integers for totals before penny rounding. */
export function packPortion(packWords: string, pour: Serving | number) {
  const text = packText(packWords);
  const sized = sizedPack(text);
  if (!sized) return null;
  const box = BAG_IN_BOX.test(text);
  const pack = box ? { ...sized, draught: false } : sized;
  if (box && typeof pour !== "number" && pour.kind !== "volume") return null;
  const packs = typeof pour === "number" ? ingredientCostPence(1, pack, pour, 0) : servingCostPence(1, pack, pour, 0);
  if (packs === null) return null;
  const ml = typeof pour === "number" ? pour : pour.kind === "unit" ? pack.unitMl : pour.ml;
  return { packs, poured: Math.round(ml * 30), capacity: pack.units * pack.unitMl * 30 };
}
