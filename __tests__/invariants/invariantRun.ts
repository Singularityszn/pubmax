import * as fc from "fast-check";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One seed for every property in a file. `INVARIANT_SEED=<n>` replays another. */
export const SEED = Number(process.env.INVARIANT_SEED ?? 20261228);
export const RUNS = Number(process.env.INVARIANT_RUNS ?? 2000);

let printed = false;

/**
 * Run a property with the shared seed, and print that seed once per file.
 * fast-check 5 reports a failure through a promise, so every caller awaits this.
 * A bare `fc.assert(...)` lets a failed property pass its test and surface only as an unhandled rejection.
 */
export async function check<Ts>(property: fc.Property<Ts>, numRuns = RUNS): Promise<void> {
  if (!printed) {
    printed = true;
    console.info(`[invariants] fast-check seed ${SEED}, numRuns ${numRuns}`);
  }
  await fc.assert(property, { seed: SEED, numRuns });
}

const PUBLIC_DATA = join(process.cwd(), "public", "data");

export function readPublicJson<T = unknown>(...path: string[]): T {
  return JSON.parse(readFileSync(join(PUBLIC_DATA, ...path), "utf8")) as T;
}

export function listPublicData(...path: string[]): string[] {
  return readdirSync(join(PUBLIC_DATA, ...path));
}

export type PackVenue = { id: string; name: string; lat: number; lng: number };

/** Every venue row in the London cell packs, as a visitor's map loads them. */
export function londonCellVenues(): PackVenue[] {
  return listPublicData()
    .filter((file) => /^venues_slim\.cell\..+\.json$/.test(file))
    .flatMap((file) => readPublicJson<{ rows: PackVenue[] }>(file).rows);
}

/** Strings that a careless reader might take for a clock, a coordinate or an id. */
export const hostileText = fc.oneof(
  fc.string(),
  fc.string({ unit: "grapheme" }),
  fc.constantFrom(
    "", " ", "\u0000", "NaN", "Infinity", "-0", "1e999", "__proto__", "constructor", "toString",
    "%", "%E0%A4%A", "a,b;c", ";;;", ",,,", "24/7", "Mo-Su", "25:61", "\u202e", "\ud800", "🍺".repeat(40),
    "<script>alert(1)</script>", "' OR 1=1 --", "../../etc/passwd", "a".repeat(5000),
  ),
);
