import type { DrinkCategory } from "@/lib/drinks";

/** The £20 lens's budget, in pence. */
const BUDGET_PENCE = 2000;

const UNITS: Record<DrinkCategory, readonly [string, string]> = {
  beer: ["pint", "pints"],
  wine: ["glass", "glasses"],
  whisky: ["measure", "measures"],
  gin: ["measure", "measures"],
  vodka: ["measure", "measures"],
  rum: ["measure", "measures"],
  cocktail: ["cocktail", "cocktails"],
  shot: ["shot", "shots"],
  "alcohol-free": ["drink", "drinks"],
  "soft-drink": ["drink", "drinks"],
  coffee: ["coffee", "coffees"],
  other: ["drink", "drinks"],
};

/**
 * How many whole drinks £20 buys at this price, or null with no price. Counted
 * in pence, so £5 buys 4 and never 3.9999.
 */
export function twentyBuysCount(priceGbp: number | null | undefined): number | null {
  if (typeof priceGbp !== "number" || !Number.isFinite(priceGbp)) return null;
  const pence = Math.round(priceGbp * 100);
  return pence > 0 ? Math.floor(BUDGET_PENCE / pence) : null;
}

/** The unit the map's drink is counted in: one and many. */
export function twentyBuysUnits(drink: DrinkCategory): readonly [string, string] {
  return UNITS[drink];
}

export function twentyBuysLabel(count: number, drink: DrinkCategory): string {
  const [one, many] = UNITS[drink];
  return `${count} ${count === 1 ? one : many}`;
}

export const TWENTY_BUYS_BUDGET_PENCE = BUDGET_PENCE;

// ---- The lens switch: off by default, remembered for the browser session.

const STORAGE_KEY = "pubmax:twenty-buys";
const listeners = new Set<() => void>();
let on: boolean | null = null;
let countUpPending = false;

function read(): boolean {
  if (on !== null) return on;
  try {
    on = window.sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    on = false;
  }
  return on;
}

export function twentyBuysOn(): boolean {
  return typeof window === "undefined" ? false : read();
}

export function setTwentyBuysOn(next: boolean): void {
  countUpPending = next && !read();
  on = next;
  try {
    if (next) window.sessionStorage.setItem(STORAGE_KEY, "1");
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // The lens still works for this page without storage.
  }
  for (const listener of listeners) listener();
}

export function subscribeTwentyBuys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True once after the reader switches the lens on, so the count runs up then and not on a reload. */
export function takeTwentyBuysCountUp(): boolean {
  const pending = countUpPending;
  countUpPending = false;
  return pending;
}
