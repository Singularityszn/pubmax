import { formatGbp } from "@/lib/formatGbp";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";

// The map controls use pintBudgetChoices so a custom limit stays visible.

export type PintPriceCap = {
  kind?: "custom";
  /** A typed £10 and Any share the stored number. Read the choice with chosenPintBudget. */
  maxPrice: number;
  /** The full label, for a chip with room for it: "Any", "≤ £5.50". */
  label: string;
  /** The label for a segmented row whose legend already says "Maximum". */
  shortLabel: string;
  /** The band dot a chip wears (the price-band colours, never coral). */
  tone: "any" | "green" | "amber";
};

export function pintPriceCapFigure(maxPrice: number): string {
  return formatGbp(maxPrice);
}

export function pintPriceCapLabel(maxPrice: number): string {
  return hasPintPriceCap(maxPrice) ? `≤ ${pintPriceCapFigure(maxPrice)}` : "Any";
}

function cap(maxPrice: number, tone: PintPriceCap["tone"]): PintPriceCap {
  if (!hasPintPriceCap(maxPrice)) {
    return { maxPrice: NO_PINT_PRICE_CAP, label: pintPriceCapLabel(maxPrice), shortLabel: "Any", tone: "any" };
  }
  return { maxPrice, label: pintPriceCapLabel(maxPrice), shortLabel: pintPriceCapFigure(maxPrice), tone };
}

const ANY_CAP = cap(NO_PINT_PRICE_CAP, "any");

export function chosenPintBudget(choice: PintPriceCap): number | null {
  return choice === ANY_CAP ? null : choice.maxPrice;
}

/**
 * The five base caps, loosest first. "Any" leads because it is the one OFF value and
 * what a fresh visitor starts on (see NO_PINT_PRICE_CAP).
 */
export const PINT_PRICE_CAPS: readonly PintPriceCap[] = [
  ANY_CAP,
  cap(7, "amber"),
  cap(6, "amber"),
  cap(5.5, "green"),
  cap(5, "green"),
];

/** The caps tightest first, the order a slider runs from left to right. */
export const PINT_PRICE_CAPS_ASCENDING: readonly PintPriceCap[] = [...PINT_PRICE_CAPS].sort(
  (a, b) => a.maxPrice - b.maxPrice,
);

/** True when `maxPrice` is the cap in force. "Any" is in force only when no cap applies. */
export function pintPriceCapIsActive(currentMaxPrice: number, capMaxPrice: number): boolean {
  return !hasPintPriceCap(capMaxPrice)
    ? !hasPintPriceCap(currentMaxPrice)
    : Math.round(currentMaxPrice * 100) === Math.round(capMaxPrice * 100);
}

/**
 * The index in PINT_PRICE_CAPS_ASCENDING of the cap nearest `maxPrice`. A value
 * from an old link or an earlier slider ("£6.25") lands on its nearest cap; a
 * tie goes to the looser cap, so a snap never hides a pub the reader could see.
 */
export function nearestPintPriceCapIndex(maxPrice: number): number {
  return nearestCapIndex(maxPrice, PINT_PRICE_CAPS_ASCENDING.map((cap) => cap.maxPrice), NO_PINT_PRICE_CAP);
}

function nearestCapIndex(maxPrice: number, caps: readonly number[], noCap: number): number {
  const value = Number.isFinite(maxPrice) && maxPrice !== noCap ? maxPrice : noCap;
  let best = caps.length - 1;
  let bestGap = Number.POSITIVE_INFINITY;
  caps.forEach((candidate, index) => {
    const gap = Math.abs(candidate - value);
    if (gap < bestGap - 1e-9 || (Math.abs(gap - bestGap) <= 1e-9 && index > best)) {
      best = index;
      bestGap = gap;
    }
  });
  return best;
}

export function nearestPintPriceCap(maxPrice: number): PintPriceCap {
  return PINT_PRICE_CAPS_ASCENDING[nearestPintPriceCapIndex(maxPrice)] ?? ANY_CAP;
}

function exactPintPriceCap(value: number): boolean {
  return Number.isFinite(value) && value >= 2 && value < 10 && Math.abs(value * 10 - Math.round(value * 10)) < 1e-9;
}

/**
 * Preserve values from £2 to £9.90 in 10p steps. Snap other external values to the
 * nearest base cap. Restore paths use this result so the displayed ceiling
 * matches the applied ceiling.
 */
export function appliedPintPriceCap(maxPrice: number): number {
  return applyCap(maxPrice, PINT_PRICE_CAPS_ASCENDING.map((cap) => cap.maxPrice), NO_PINT_PRICE_CAP, exactPintPriceCap, nearestCapIndex);
}

function applyCap(maxPrice: number, caps: readonly number[], noCap: number, exact: typeof exactPintPriceCap, nearest: typeof nearestCapIndex): number {
  return exact(maxPrice) ? maxPrice : caps[nearest(maxPrice, caps, noCap)] ?? noCap;
}

export function appliedPintPriceCapScript(): string {
  return `(maxPrice) => (${applyCap.toString()})(maxPrice,${JSON.stringify(PINT_PRICE_CAPS_ASCENDING.map((cap) => cap.maxPrice))},${NO_PINT_PRICE_CAP},${exactPintPriceCap.toString()},${nearestCapIndex.toString()})`;
}

/** Only the saved dial uses 10 as its off value. Search can ask for exactly £10. */
export function pintBudgetChoices(value: number | null, dialOnly = false) {
  const active = value === null ? ANY_CAP : PINT_PRICE_CAPS.find((entry) =>
    entry !== ANY_CAP && pintPriceCapIsActive(value, entry.maxPrice));
  if (active || value === null || (dialOnly && !exactPintPriceCap(value))) {
    return { options: PINT_PRICE_CAPS, active };
  }
  const shortLabel = pintPriceCapFigure(value);
  const custom: PintPriceCap = {
    kind: "custom", maxPrice: value, shortLabel, label: `≤ ${shortLabel}`,
    tone: nearestPintPriceCap(value).tone === "green" ? "green" : "amber",
  };
  const prices = [...PINT_PRICE_CAPS.slice(1), custom].sort((a, b) => b.maxPrice - a.maxPrice);
  return { options: [ANY_CAP, ...prices], active: custom };
}

export function pintPriceCapsFor(value: number): readonly PintPriceCap[] {
  return pintBudgetChoices(hasPintPriceCap(value) ? value : null, true).options;
}
