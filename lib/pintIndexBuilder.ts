import { normalizeVenueIdentityName } from "../scripts/lib/venueCanonicalization.mjs";
import { postcodesMatch } from "@/lib/foodHygiene";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { isBeerPintBundleRow, isBeerPintPriceRow } from "@/lib/beerPintServing";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { stableVenueIdFromKey, venueGroupingKey, type VenuePrice } from "@/lib/venues";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { pintIndexMonthWindow, pintIndexObservationsByMonth } from "@/lib/pintIndexArchive";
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
  address?: string;
  lat: number;
  lng: number;
};

/** The pint price a pub's map pin shows. */
type IndexMapPint = {
  venueId: string;
  pricePence: number;
  observedAt: string;
  publisher: string;
  sourceUrl: string;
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
  /** The league shows these prices, so a pub reads the same here and on the map. */
  mapPints?: readonly IndexMapPint[];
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

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function pubNameKey(name: string): string {
  return normalizeVenueIdentityName(name)
    .replace(/\b(?:[0-9]|10)\b/g, n => NUMBER_WORDS[Number(n)]!)
    .replaceAll(" ", "");
}

function streetKey(address = ""): string {
  return address.toLowerCase().replace(/[,\s]+/g, " ").trim();
}

function sameLocation(a: IndexVenueFact, b: IndexVenueFact): boolean {
  const distance = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  if (distance <= 25) return true;
  // A postcode can be copied to a different branch kilometres away.
  if (distance > 300) return false;
  if (postcodesMatch(a.address ?? null, b.address ?? null)) return true;
  const street = streetKey(a.address);
  return /^\d+\w?\s+[a-z]/.test(street) && street === streetKey(b.address);
}

// Group only priced London venues. Compare each candidate directly to the
// newest record, so a chain of nearby names cannot join two distant pubs.
function mergeDuplicatePubs(observations: PintIndexObservation[], venues: PintIndexBuildInput["venues"]) {
  const byName = new Map<string, PintIndexObservation[]>();
  const duplicates = new Map<string, PintIndexObservation>();
  const latest = latestPintIndexObservations(observations).sort((a, b) =>
    b.observedAt.localeCompare(a.observedAt) || a.pricePence - b.pricePence || a.venueId.localeCompare(b.venueId));
  for (const row of latest) {
    const name = pubNameKey(row.pubName);
    if (!name) continue;
    const candidates = byName.get(name) ?? [];
    const match = candidates.find(other => sameLocation(venues.get(row.venueId)!, venues.get(other.venueId)!));
    if (match) duplicates.set(row.venueId, match);
    else {
      candidates.push(row);
      byName.set(name, candidates);
    }
  }
  for (const row of observations) {
    const match = duplicates.get(row.venueId);
    if (!match) continue;
    row.venueId = match.venueId;
    row.pubName = match.pubName;
    row.boroughCode = match.boroughCode;
    row.boroughName = match.boroughName;
  }
  return duplicates.size;
}

/**
 * A listing at or after a pub's map pint gives way to it. Older listings stay
 * for the monthly archive. A newer Pint Drop stays, because it leads on the map.
 */
function preferMapPints(observations: PintIndexObservation[], isMapPint: (id: string) => boolean, isDrop: (id: string) => boolean) {
  const chosen = new Map(latestPintIndexObservations(observations.filter(row => isMapPint(row.sourceId)))
    .map(row => [row.venueId, row]));
  return observations.filter(row => {
    const map = chosen.get(row.venueId);
    if (!map || row === map) return true;
    if (Date.parse(row.observedAt) < Date.parse(map.observedAt)) return true;
    return isDrop(row.sourceId) && Date.parse(row.observedAt) > Date.parse(map.observedAt);
  });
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

  const listedVenues = new Set(observations.map(row => row.venueId));
  for (const pint of input.mapPints ?? []) {
    if (!listedVenues.has(input.canonical?.(pint.venueId) ?? pint.venueId)) continue;
    add(pint.venueId, pint.pricePence / 100, pint.observedAt, {
      id: `map-${pint.venueId}`, kind: "listed", publisher: pint.publisher, sourceUrl: pint.sourceUrl, licence: null,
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

  const duplicateVenueCount = mergeDuplicatePubs(observations, input.venues);
  const kept = preferMapPints(observations, id => id.startsWith("map-"), id => id.startsWith("drop-"));
  // Keep the latest price per pub in each UTC month for the archive.
  const monthly = [...pintIndexObservationsByMonth(kept).values()].flatMap(latestPintIndexObservations);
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
  const month = new Date(now).toISOString().slice(0, 7);
  const assessedThrough = new Date(Date.parse(pintIndexMonthWindow(month).start) - 1).toISOString();

  return {
    snapshot: {
      schemaVersion: 1,
      snapshotId: input.snapshotId ?? `london-pint-index-public-${generatedAt.slice(0, 10).replace(/-/g, "")}-v1`,
      status: observations.length > 0 ? "published" : "empty",
      generatedAt,
      // A closed month can be published even if no new pint has arrived since.
      assessedThrough,
      observationWindow,
      classification: input.classification,
      sources: sources.filter(source => used.has(source.id)),
      observations: monthly,
      excluded,
    } satisfies PintIndexSnapshot,
    duplicateVenueCount,
    examined: observations.length + [...excludedCounts.values()].reduce((sum, n) => sum + n, 0),
    published: monthly.length,
  };
}
