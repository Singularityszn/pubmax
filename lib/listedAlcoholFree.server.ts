import "server-only";

import { crc32 } from "node:zlib";

import { readBuildPack } from "@/lib/buildPack.server";
import { measureFromServingSize, statedDrinkMeasure, type DrinkMeasure } from "@/lib/drinkMeasure";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { listedReadDay, type ListedAlcoholFreeRow } from "@/lib/listedAlcoholFree";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { readAllDrinkPriceUpdates } from "@/lib/priceUpdates.server";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { getVenuePriceDataset } from "@/lib/venuePriceIndex";
import { groupVenuePrices, venueGroupingKey, type Venue } from "@/lib/venues";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";

// The listed alcohol-free prices a dry round plans with (lib/dryRound.ts): the reviewed
// drink publish and the listed site-harvest rows of the UK price bundle. An estimate
// never passes authoritativeBundleRows. Each pub keeps its cheapest row per stated
// measure and every row with an unknown size.

const LABEL_MAX = 60;

/** An alcohol-free row needs a name, so the answer can say what it is. */
function isAlcoholFreeLabel(label: string | null | undefined): boolean {
  return typeof label === "string" && label.trim().length >= 3;
}

type MenuCandidate = {
  priceGbp: number;
  observedOn: string | null;
  publisher: string | null;
  drinkLabel: string;
  measure: DrinkMeasure | null;
};

function cleanLabel(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1).trimEnd()}…` : text;
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function fromDrinkUpdate(update: DrinkPriceUpdate): MenuCandidate | null {
  if (update.lane === "demo" || update.category !== "alcohol-free") return null;
  if (!positive(update.priceGbp) || !isAlcoholFreeLabel(update.drinkName)) return null;
  return {
    priceGbp: update.priceGbp,
    observedOn: listedReadDay(update.observedAt),
    publisher: update.source.label.trim() || null,
    drinkLabel: cleanLabel(update.drinkName),
    measure: measureFromServingSize(update.servingSize),
  };
}

// The bundle's own drink-price-update rows repeat what `drinkUpdates` already
// carries, so only its site-harvest rows are read here.
function fromBundleRow(row: UkPriceBundleRow): MenuCandidate | null {
  if (row.lane !== "site-harvest" || row.category !== "alcohol-free") return null;
  if (!positive(row.priceGbp) || !row.sourceUrl || !isAlcoholFreeLabel(row.drinkLabel)) return null;
  return {
    priceGbp: row.priceGbp,
    observedOn: listedReadDay(row.observedAt),
    publisher: row.publisher?.trim() || hostOf(row.sourceUrl),
    drinkLabel: cleanLabel(row.drinkLabel ?? ""),
    measure: measureFromServingSize(row.servingSize),
  };
}

/** Generic containers do not establish an equivalent serving size. */
function isComparableMeasure(measure: DrinkMeasure | null): measure is DrinkMeasure {
  return measure === "pint" || measure === "half"
    || measure === "125ml" || measure === "175ml" || measure === "250ml";
}

/** Select comparable candidates and retain unranked unknown sizes. */
function cheapestPerMeasure(venueId: string, candidates: readonly MenuCandidate[]): ListedAlcoholFreeRow[] {
  const best = new Map<DrinkMeasure, MenuCandidate>();
  // Two reads of one drink at one price are one row, dated by the newer read.
  const unmeasured = new Map<string, MenuCandidate>();
  for (const candidate of candidates) {
    if (!isComparableMeasure(candidate.measure)) {
      const twinKey = JSON.stringify([candidate.drinkLabel.toLowerCase(), candidate.measure, candidate.priceGbp]);
      const held = unmeasured.get(twinKey);
      if (!held || (candidate.observedOn ?? "") > (held.observedOn ?? "")) unmeasured.set(twinKey, candidate);
      continue;
    }
    const held = best.get(candidate.measure);
    if (
      !held
      || candidate.priceGbp < held.priceGbp
      || (candidate.priceGbp === held.priceGbp && candidate.drinkLabel < held.drinkLabel)
    ) {
      best.set(candidate.measure, candidate);
    }
  }
  // Suppress an unsized read when a matching bottle read is available.
  const bottled = new Set(
    [...unmeasured.values()]
      .filter((candidate) => candidate.measure === "bottle")
      .map((candidate) => JSON.stringify([candidate.drinkLabel.toLowerCase(), candidate.priceGbp])),
  );
  const sizeNamed = [...unmeasured.values()].filter((candidate) =>
    candidate.measure !== null
    || !bottled.has(JSON.stringify([candidate.drinkLabel.toLowerCase(), candidate.priceGbp])));
  return [...best.values(), ...sizeNamed].map((candidate) => [
    venueId,
    candidate.priceGbp,
    candidate.observedOn,
    candidate.publisher,
    candidate.drinkLabel,
    candidate.measure,
  ]);
}

function venueDrinkKey(venue: Venue): string | null {
  const lead = venue.prices[0];
  return lead ? venueGroupingKey(lead) : null;
}

/** Pure over its inputs, so a test can hand in fixtures. */
export function buildListedAlcoholFreeRows(
  venues: readonly Venue[],
  drinkUpdates: readonly DrinkPriceUpdate[],
  bundleByVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>,
): ListedAlcoholFreeRow[] {
  const updatesByKey = Map.groupBy(drinkUpdates, ({ venueKey }) => venueKey);
  return venues.flatMap((venue) => {
    if (!isPublicRankablePub(venue)) return [];
    const key = venueDrinkKey(venue);
    return cheapestPerMeasure(venue.id, [
      ...((key && updatesByKey.get(key)) || []).flatMap((update) => fromDrinkUpdate(update) ?? []),
      ...authoritativeBundleRows(bundleByVenue.get(venue.id) ?? []).flatMap((row) => fromBundleRow(row) ?? []),
    ]);
  });
}

/** Null when any source could not be read: a failed read is not an empty list. */
async function readRows(venueRead: Promise<Venue[]>): Promise<ListedAlcoholFreeRow[] | null> {
  try {
    const [venues, drinkUpdates, bundle] = await Promise.all([
      venueRead,
      readAllDrinkPriceUpdates(),
      ukPriceBundleRowsByVenue(),
    ]);
    // The landing reader also returns [] when the London dataset could not be read.
    if (bundle.status === "unavailable" || !venues.length || !drinkUpdates) return null;
    return buildListedAlcoholFreeRows(venues, drinkUpdates, bundle.byVenue);
  } catch {
    return null;
  }
}

type AlcoholFreePack = { rows: readonly ListedAlcoholFreeRow[]; checksum: number };

function isListedRow(row: unknown): row is ListedAlcoholFreeRow {
  if (!Array.isArray(row) || row.length !== 6) return false;
  const [id, price, day, publisher, label, measure] = row;
  return typeof id === "string" && id.length > 0 && positive(price)
    && listedReadDay(day) === day && (publisher === null || typeof publisher === "string")
    && isAlcoholFreeLabel(label) && statedDrinkMeasure(measure) === measure;
}

/** Include temporarily closed pubs. The same closure check as the venue index runs on the day of the Plan. */
export async function buildListedAlcoholFreePack(): Promise<AlcoholFreePack> {
  const venues = getVenuePriceDataset().then(({ rows }) => groupVenuePrices(rows));
  const rows = await readRows(venues);
  if (!rows) throw new Error("Cannot build Dry round prices from incomplete menus");
  return { rows, checksum: crc32(JSON.stringify(rows)) };
}

async function readListedAlcoholFreeRows(): Promise<readonly ListedAlcoholFreeRow[] | null> {
  const pack = await readBuildPack<AlcoholFreePack>("listed_alcohol_free");
  if (Array.isArray(pack?.rows) && pack.checksum === crc32(JSON.stringify(pack.rows)) && pack.rows.every(isListedRow)) {
    return pack.rows.filter(([id]) => !isVerifiedClosedCuratedVenue(id));
  }
  return readRows(loadPintPriceLandingVenues());
}

let listedAlcoholFree: Promise<readonly ListedAlcoholFreeRow[] | null> | null = null;
let listedDay = "";

/** Share a successful read until closures change at midnight UTC. Retry a failed read on the next request. */
export function loadListedAlcoholFreeRows(): Promise<readonly ListedAlcoholFreeRow[] | null> {
  const day = new Date().toISOString().slice(0, 10);
  if (listedDay !== day) {
    listedDay = day;
    listedAlcoholFree = null;
  }
  const pending = (listedAlcoholFree ??= readListedAlcoholFreeRows());
  void pending.then((rows) => {
    if (!rows && listedAlcoholFree === pending) listedAlcoholFree = null;
  });
  return pending;
}
