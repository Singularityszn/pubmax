// Shared arbitraries and real-data readers for the price invariant files.
// Scratch proof: see the label on each property (PROVED, HELD or BROKEN).
//
// Run one file at a time: npx vitest run __tests__/invariants/<file> --silent=false
// (the seed line of a green run shows only with --silent=false).
// prices.counterexamples.property.test.ts fails on purpose. Every other file passes.
//
// Worth keeping under docs/rules/tests-harness-and-fences.md (marked KEEP in the files):
//   1. prices.currency: a route total is a sum in one currency.
//   2. prices.counterexamples: Find cheaper nearby for an Irish pub (after the fix, in __tests__/cheaperNearby.test.ts).
//   3. prices.counterexamples: the Plan map price of an Irish start pub (after the fix).
//   4. prices.counterexamples: the chat plan card with Irish stops (after the fix, in __tests__/messagePlanDetail.test.ts).
// Everything else is scratch proof and can be deleted.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import * as fc from "fast-check";

import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";
import { parseUkBaseShard, type UkBasePub } from "@/lib/ukBasePubs";

const RUNS = 2000;
const fromEnv = Number(process.env.PRICE_INVARIANT_SEED);
/** One seed per file run. Set PRICE_INVARIANT_SEED to replay a run. */
const SEED = Number.isInteger(fromEnv) ? fromEnv : Math.floor(Math.random() * 2 ** 31);
export const run = { numRuns: RUNS, seed: SEED } as const;

export function printSeed(file: string): void {
  console.log(`[prices invariants] ${file}: fast-check seed ${SEED}, numRuns ${RUNS} (replay with PRICE_INVARIANT_SEED=${SEED})`);
}

const root = process.cwd();
const json = (...parts: string[]): unknown => JSON.parse(readFileSync(path.join(root, ...parts), "utf8"));

// ---- Arbitraries -----------------------------------------------------------

/** A whole number of pence in the range a pub charges. */
export const pence = fc.integer({ min: 1, max: 3000 });
/** A realistic price in pounds, built from whole pence. */
const realisticPrice = pence.map((p) => p / 100);

/** Half-pence boundaries: k.xx5 written as a decimal literal, and its float neighbours. */
const halfPennyPrice = fc.tuple(fc.integer({ min: 0, max: 3000 }), fc.constantFrom(-1e-9, 0, 1e-9))
  .map(([p, nudge]) => Number(`${Math.floor(p / 100)}.${String(p % 100).padStart(2, "0")}5`) + nudge);

/** Numbers that a careless caller can pass: NaN, zero, negatives, half pennies and huge values. */
export const hostileNumber: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: realisticPrice },
  { weight: 3, arbitrary: halfPennyPrice },
  { weight: 1, arbitrary: fc.constantFrom(Number.NaN, 0, -0, -0.01, -5, 0.004, 0.005, 0.0049999, 0.995, 0.999, 1e-7) },
  { weight: 1, arbitrary: fc.constantFrom(1e6, 1e15, 1e21, 1e22, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY) },
  { weight: 1, arbitrary: fc.double({ noNaN: false }) },
);

export const osmRef = fc.tuple(fc.constantFrom("n", "w", "r"), fc.integer({ min: 1, max: 99_999_999_999 })).map(([kind, n]) => `${kind}${n}`);
export const ieVenueId = osmRef.map((ref) => `venue-ie-${ref}`);
const ukBaseVenueId = osmRef.map((ref) => `venue-uk-${ref}`);
const cityVenueId = fc.tuple(fc.constantFrom("mcr", "bhm", "lds", "liv", "oxf", "dur", "glw", "bri", "cam", "bat", "lla"), fc.stringMatching(/^[a-z0-9]{1,12}$/))
  .map(([prefix, rest]) => `venue-${prefix}-${rest}`);
const londonVenueId = fc.stringMatching(/^[a-z0-9]{5,7}$/).map((hash) => `venue-${hash}`);
export const poundVenueId = fc.oneof(ukBaseVenueId, cityVenueId, londonVenueId);
export const anyVenueId = fc.oneof(ieVenueId, poundVenueId);

/** Pub names: plain, accented, emoji, right-to-left and combining marks. */
export const unicodeName = fc.oneof(
  fc.constantFrom("The Crown", "Kitty Ó Sé’s", "O’Neill’s", "Zum Löwen", "Café René", "Cafe\u0301 Rene\u0301", "الحانة", "🍺 Bar", "", " ", "THE CROWN", "the crown"),
  fc.string({ unit: "grapheme", maxLength: 24 }),
);

export const isoDay = fc.tuple(fc.integer({ min: 2019, max: 2027 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

// ---- Real rows -------------------------------------------------------------

let londonRows: VenuePrice[] | null = null;
/** Every row of the London pint list, as published. */
export function realLondonPriceRows(): VenuePrice[] {
  londonRows ??= json("public", "data", "pint_prices_app_dataset.json") as VenuePrice[];
  return londonRows;
}

let londonVenues: Venue[] | null = null;
/** Every London venue, grouped by the app's own grouping. */
export function realLondonVenues(now: number): Venue[] {
  londonVenues ??= groupVenuePrices(realLondonPriceRows(), now);
  return londonVenues;
}

type SlimRow = Record<string, unknown> & { id: string; name: string; lat: number; lng: number; cheapestPrice: number | null };
/** Every row of the slim venue index. */
export function realSlimRows(): SlimRow[] {
  return (json("public", "data", "venues_slim.json") as { rows: SlimRow[] }).rows;
}

type IeRawRow = Record<string, unknown> & { venueId: string; priceEur?: number; category: string; servingSize?: string; drinkLabel?: string; lat: number; lng: number };
export function realIeRows(): IeRawRow[] {
  return (json("public", "data", "ie_prices", "rows.json") as { rows: IeRawRow[] }).rows;
}

let basePubs: UkBasePub[] | null = null;
/** Every pub of the UK and Ireland base layer, read by the app's own shard parser. */
export function realBasePubs(): UkBasePub[] {
  if (basePubs) return basePubs;
  const packs = path.join(root, "public", "data", "uk_base", "packs");
  const manifest = json("public", "data", "uk_base", "manifest.json") as { estimateComputedAt?: string };
  basePubs = [];
  for (const pack of readdirSync(packs)) {
    for (const file of readdirSync(path.join(packs, pack))) {
      basePubs.push(...parseUkBaseShard(JSON.parse(readFileSync(path.join(packs, pack, file), "utf8")), manifest.estimateComputedAt));
    }
  }
  return basePubs;
}

export function realDrinkPriceUpdateFiles(): { file: string; updates: Record<string, unknown>[] }[] {
  const dir = path.join(root, "public", "data", "drink_price_updates");
  return readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => ({
    file,
    updates: ((JSON.parse(readFileSync(path.join(dir, file), "utf8")) as { updates?: Record<string, unknown>[] }).updates ?? []),
  }));
}

export function realPintIndexSnapshot(): Record<string, unknown> {
  return json("public", "data", "pint_index_snapshot.json") as Record<string, unknown>;
}

/** A comparator is a consistent total preorder on these items: reflexive zero, antisymmetric, transitive, never NaN. */
export function comparatorFaults<T>(items: readonly T[], compare: (a: T, b: T) => number): string | null {
  const sign = (a: T, b: T) => {
    const value = compare(a, b);
    return Number.isNaN(value) ? Number.NaN : Math.sign(value);
  };
  for (const a of items) {
    if (sign(a, a) !== 0) return `compare(a, a) is ${compare(a, a)}`;
    for (const b of items) {
      const ab = sign(a, b);
      if (Number.isNaN(ab)) return "compare returned NaN";
      if (ab !== -sign(b, a) && !(ab === 0 && sign(b, a) === 0)) return `not antisymmetric: ${ab} against ${sign(b, a)}`;
      for (const c of items) {
        if (ab <= 0 && sign(b, c) <= 0 && sign(a, c) > 0) return "not transitive";
        if (ab === 0 && sign(a, c) !== sign(b, c)) return "equal items order a third item differently";
      }
    }
  }
  return null;
}
