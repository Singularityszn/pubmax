import "server-only";

import { promises as fs } from "fs";
import path from "path";

import { log } from "@/lib/log";
import { UK_PRICE_BUNDLE_FILE, UK_PRICE_INDEX_FILE } from "@/lib/ukPriceIndexFile.mjs";
import { UkPriceIndex } from "@/lib/ukPriceIndex";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

import {
  bundleRowsByVenue,
  parseUkPriceBundleRows,
  type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";

// The bundle, opened once per process and indexed by the venue each row is about.
//
// A production server opens the generated index (lib/ukPriceIndex.ts), which decodes one
// pub at a time. Expanding all 600,000 rows cost a cold server seconds before its first
// answer. Development, tests and the data builders read the committed bundle itself, so a
// changed bundle never waits for a rebuild.
//
// A READ THAT FAILED IS NEVER CACHED, and it is never an empty bundle either.
// The answer is THREE-WAY (`ready`, `empty`, `unavailable`) for the reason every
// other read in this tree is: a surface that cannot tell "this pub has no price"
// from "we could not look" will word one as the other, and a pub with no price
// is a thing we say out loud. One bad render would otherwise leave an empty
// dataset in place for the life of the process.

export type UkPriceBundleReadStatus = "ready" | "empty" | "unavailable";

type UkPriceBundleRead = {
  status: UkPriceBundleReadStatus;
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>;
};

const BUNDLE_PATH = path.join(/* turbopackIgnore: true */ process.cwd(), UK_PRICE_BUNDLE_FILE);

const INDEX_PATH = path.join(/* turbopackIgnore: true */ process.cwd(), UK_PRICE_INDEX_FILE);

const UNAVAILABLE: UkPriceBundleRead = { status: "unavailable", byVenue: new Map() };

let cached: UkPriceBundleRead | null = null;
let pending: Promise<UkPriceBundleRead> | null = null;

async function readIndex(): Promise<UkPriceIndex | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    return new UkPriceIndex(await fs.readFile(/* turbopackIgnore: true */ INDEX_PATH));
  } catch (error) {
    log("error", "uk_price_index.read_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

async function readBundle(): Promise<UkPriceBundleRead["byVenue"]> {
  const raw = await fs.readFile(/* turbopackIgnore: true */ BUNDLE_PATH, "utf8");
  return bundleRowsByVenue(parseUkPriceBundleRows(JSON.parse(raw)));
}

async function load(): Promise<UkPriceBundleRead> {
  try {
    const byVenue = (await readIndex()) ?? (await readBundle());
    const read: UkPriceBundleRead = { status: byVenue.size > 0 ? "ready" : "empty", byVenue };
    cached = read;
    return read;
  } catch {
    // Deliberately NOT cached: a read we could not run says nothing about the
    // bundle, and freezing it would turn one bad moment into a permanent one.
    return UNAVAILABLE;
  } finally {
    pending = null;
  }
}

async function readUkPriceBundle(): Promise<UkPriceBundleRead> {
  if (cached) return cached;
  pending ??= load();
  return pending;
}

/** Every row the bundle holds, keyed by venue, for a view that ranks many pubs. */
export async function ukPriceBundleRowsByVenue(): Promise<{
  status: UkPriceBundleReadStatus;
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>;
}> {
  const read = await readUkPriceBundle();
  return { status: read.status, byVenue: read.byVenue };
}

/** One bundle read that answers for many venues, each through the same alias rule as ukPriceBundleRowsFor. */
export async function ukPriceBundleReader(): Promise<{
  status: UkPriceBundleReadStatus;
  rowsFor: (venueId: string) => UkPriceBundleRow[];
}> {
  const [read, aliases] = await Promise.all([readUkPriceBundle(), loadVenueAliasResolver({ joined: false })]);
  return {
    status: read.status,
    rowsFor: (venueId) => aliases.storedIds(venueId).flatMap((id) => read.byVenue.get(id) ?? []),
  };
}

/** Every row the bundle holds about one venue, in the order it states them. */
export async function ukPriceBundleRowsFor(venueId: string): Promise<{
  status: UkPriceBundleReadStatus;
  rows: UkPriceBundleRow[];
}> {
  const read = await readUkPriceBundle();
  const ids = (await loadVenueAliasResolver({ joined: false })).storedIds(venueId);
  return { status: read.status, rows: ids.flatMap((id) => read.byVenue.get(id) ?? []) };
}


export function resetUkPriceBundleForTests(): void {
  if (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  ) {
    cached = null;
    pending = null;
  }
}
