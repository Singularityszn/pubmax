import { isBeerPintBundleRow, isBeerPintPriceRow } from "@/lib/beerPintServing";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { stableVenueIdFromKey, venueGroupingKey, type VenuePrice } from "@/lib/venues";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { pintIndexObservationsByMonth } from "@/lib/pintIndexArchive";
import { measureIsPint, type DrinkMeasure } from "@/lib/drinkMeasure";
import {
  confirmationIsLive,
  type PintDropConfirmation,
} from "@/lib/pintDropConfirmation";
import { confirmationPairPresent, confirmationPartnerIndex } from "@/lib/pintDropConfirmationRecord";
import {
  boroughCode,
  latestPintIndexObservations,
  LONDON_BOROUGH_NAMES,
  type LondonBoroughName,
  type PintIndexObservation,
  type PintIndexSnapshot,
  type PintIndexSource,
} from "@/lib/pintIndex";

/** Public Pint Drops retain confirmation details when available. */
export type IndexDropRow = {
  id: string;
  venueId: string;
  priceGbp: number | null;
  /**
   * The serving the price is about. Absent reads as `pint`, so every row
   * written before migration 0147 is cited exactly as it was.
   */
  measure?: DrinkMeasure;
  drink?: string;
  /** ISO instant the drop was logged: the night the price was seen. */
  createdAt: string;
  confirmation?: PintDropConfirmation | null;
};

/** What the Index needs to know about a pub: its name and where it stands. */
export type IndexVenueFact = {
  name: string;
  lat: number;
  lng: number;
};

/** Why a price did not reach the snapshot. Closed, and each is counted. */
export const PINT_INDEX_EXCLUSION_REASONS = [
  "date_missing",
  "measure_not_pint",
  "price_not_recorded",
  "venue_not_in_index",
  "venue_outside_london_boroughs",
] as const;
type PintIndexExclusionReason = (typeof PINT_INDEX_EXCLUSION_REASONS)[number];

const EXCLUSION_NOTE: Record<PintIndexExclusionReason, string> = {
  date_missing: "The price has no valid observation date.",
  measure_not_pint:
    "The price is for another measure, so it says nothing about what a pint costs. It is never scaled into one.",
  price_not_recorded: "A record without a price says nothing about what a pint costs.",
  venue_not_in_index: "The venue is missing, closed or not a public pub.",
  venue_outside_london_boroughs:
    "The pub's point falls outside every London borough boundary, so this Index does not cover it.",
};

export type PintIndexBuildInput = {
  drops: readonly IndexDropRow[];
  prices?: readonly VenuePrice[];
  bundle?: readonly UkPriceBundleRow[];
  canonical?: (id: string) => string;
  /** Venue id to its name and point. A missing id is counted, never guessed. */
  venues: ReadonlyMap<string, IndexVenueFact>;
  /** Point to borough. The caller owns the boundary artifact and its version. */
  classify: (lat: number, lng: number) => LondonBoroughName | null;
  snapshotId?: string;
  generatedAt: string;
  classification: PintIndexSnapshot["classification"];
  /** Who publishes the citation, and where one drop resolves to for a reader. */
  publisher: string;
  dropUrl: (dropId: string) => string;
  licence: string | null;
};

const BOROUGH_NAME_SET: ReadonlySet<string> = new Set(LONDON_BOROUGH_NAMES);

function isAddOn(label: string | undefined): boolean {
  return /^\s*(?:\+|add(?:[- ]on)?\b|upgrade\b|supplement\b)/i.test(label ?? "");
}

function pricePenceOf(priceGbp: number | null): number | null {
  if (typeof priceGbp !== "number" || !Number.isFinite(priceGbp) || priceGbp <= 0) return null;
  const pence = Math.round(priceGbp * 100);
  return pence > 0 ? pence : null;
}

export function buildPintIndexSnapshot(input: PintIndexBuildInput) {
  const now = Date.parse(input.generatedAt);
  const sources: PintIndexSource[] = [];
  const observations: PintIndexObservation[] = [];
  const excludedCounts = new Map<PintIndexExclusionReason, number>();
  const count = (reason: PintIndexExclusionReason): void => {
    excludedCounts.set(reason, (excludedCounts.get(reason) ?? 0) + 1);
  };

  function add(id: string, priceGbp: number | null, date: string | null, source: PintIndexSource) {
    const venueId = input.canonical?.(id) ?? id;
    const pricePence = pricePenceOf(priceGbp);
    if (pricePence === null) return count("price_not_recorded");
    const time = pintObservationTime(date, now);
    if (time === null) return count("date_missing");
    const venue = input.venues.get(venueId);
    if (!venue) return count("venue_not_in_index");
    const boroughName = input.classify(venue.lat, venue.lng);
    if (!boroughName || !BOROUGH_NAME_SET.has(boroughName)) return count("venue_outside_london_boroughs");
    sources.push(source);
    observations.push({
      venueId, pubName: venue.name, boroughCode: boroughCode(boroughName), boroughName,
      pricePence, observedAt: new Date(time).toISOString(), sourceId: source.id,
    });
  }

  for (const row of input.prices ?? []) {
    // Only pass drink, measure and price evidence. Map visibility flags do
    // not decide whether this is a recorded pint.
    const { price_gbp, price_superseded, pint_name, measure } = row;
    if (isAddOn(pint_name) || !isBeerPintPriceRow({ price_gbp, price_superseded, pint_name, measure })) continue;
    const source = namedLegacyPintPriceSource(row);
    if (!source || row.price_gbp === null) continue;
    add(stableVenueIdFromKey(venueGroupingKey(row)), row.price_gbp, legacyPintPriceObservedAt(row, now), {
      id: `price-${row.app_price_id}`, kind: "listed", publisher: source.label, sourceUrl: source.url, licence: null,
    });
  }

  for (const [index, row] of authoritativeBundleRows(input.bundle ?? []).entries()) {
    if (isAddOn(row.drinkLabel) || !isBeerPintBundleRow(row) || !row.publisher || !row.sourceUrl) continue;
    add(row.venueId, row.priceGbp, row.observedAt, {
      id: `bundle-${index}`, kind: "listed", publisher: row.publisher, sourceUrl: row.sourceUrl, licence: null,
    });
  }

  const partners = confirmationPartnerIndex(input.drops);
  for (const drop of input.drops) {
    if (!measureIsPint(drop.measure) || isAddOn(drop.drink) || !isBeerPintPriceRow({ pint_name: drop.drink })) {
      count("measure_not_pint");
      continue;
    }
    const confirmation = drop.confirmation;
    const evidence = confirmation && confirmationIsLive(confirmation, now) &&
        confirmationPairPresent(drop, input.drops, partners)
      ? { kind: "confirmed_pint_drop" as const, confirmationId: confirmation.confirmationId, reviewState: "confirmed" as const }
      : { kind: "pint_drop" as const };
    add(drop.venueId, drop.priceGbp, drop.createdAt, {
      id: `drop-${drop.id}`, ...evidence, publisher: input.publisher,
      sourceUrl: input.dropUrl(drop.id), licence: input.licence,
    });
  }

  // Keep the latest price per pub in each UTC month for the archive.
  const monthly = [...pintIndexObservationsByMonth(observations).values()].flatMap(latestPintIndexObservations);
  const used = new Set(monthly.map(row => row.sourceId));
  const times = monthly.map((observation) => Date.parse(observation.observedAt));
  const observationWindow =
    times.length > 0
      ? {
          start: new Date(Math.min(...times)).toISOString(),
          end: new Date(Math.max(...times)).toISOString(),
        }
      : null;

  const excluded = PINT_INDEX_EXCLUSION_REASONS
    .filter(reason => excludedCounts.has(reason))
    .map(reason => ({
      reason,
      observationCount: excludedCounts.get(reason) ?? 0,
      note: EXCLUSION_NOTE[reason],
    }));
  const generatedAt = observationWindow?.end ?? input.generatedAt;

  return {
    snapshot: {
      schemaVersion: 1,
      snapshotId: input.snapshotId ?? `london-pint-index-public-${generatedAt.slice(0, 10).replace(/-/g, "")}-v1`,
      status: observations.length > 0 ? "published" : "empty",
      generatedAt,
      observationWindow,
      classification: input.classification,
      sources: sources.filter(source => used.has(source.id)),
      observations: monthly,
      excluded,
    } satisfies PintIndexSnapshot,
    examined: observations.length + [...excludedCounts.values()].reduce((sum, n) => sum + n, 0),
    published: monthly.length,
  };
}
