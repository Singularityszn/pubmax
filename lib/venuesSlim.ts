// Client-safe loader for the SLIM venue index (public/data/venues_slim.json,
// built by scripts/build_slim_index.mjs). This is the minimum the map needs to
// render pins + labels + price colour + neighbourhood + filter hints: the map fetches THIS
// (~400 KB) on load
// instead of the heavier source datasets, and fetches per-venue detail lazily
// via /api/venue/[id] only when a venue is opened.
//
// Legacy pub ids remain byte-identical to the "venue-…" ids groupVenuePrices
// produces, while curated rows retain their governed seed ids. In both cases a
// slim pin deep-links and fetches detail through the same canonical id.
//
// Mirrors lib/pois.ts#loadPois defensiveness: hand/refresh-generated JSON can
// drift, so malformed rows are dropped rather than allowed to poison the map.
//
// Offline (issue #32): the service worker caches the /data/… bytes; on top of
// that, every COMPLETE load is mirrored into IndexedDB (lib/offlineCache.ts)
// so a fetch that fails ENTIRELY (no SW yet, dead cellar signal on a cold tab)
// can still return the last parsed index instead of an empty map. A payload
// that dropped malformed rows is never stored: a later fetch failure would
// otherwise treat a truncated index as the whole city.

import { fairPintDrawPending, waitForFairPintDraw } from "@/lib/mapFirstVisitArrivalGate";
import { isSampledPintEstimate } from "@/lib/sampledPintEstimate";
import { discardBody } from "@/lib/responseBody";
import { takeEarlyWarmJson } from "@/lib/mapEarlyWarm";
import { getCity, type CityId, DEFAULT_CITY_ID } from "@/lib/cities";
import { LONDON_NEARBY_PRICES_FILE } from "@/lib/nearbyPricePack";
import { isFoodCategory, type FoodCategory } from "@/lib/food";
import { offlineCache } from "@/lib/offlineCache";
import { isVenueKind } from "@/lib/venueKinds";
import type { VenueFilterHints, VenueKind } from "@/lib/venues";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { FairPintEvidence } from "@/lib/fairPint";
import {
  INITIAL_SLIM_LOAD_LIFECYCLE,
  transitionSlimLoadLifecycle,
  type SlimLoadLifecycleEvent,
  type SlimLoadLifecycleState,
} from "@/lib/slimLoadLifecycle";
import { slimVenueNameFields } from "@/lib/venueDisplay";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import { isVenueFeatureObservation } from "@/lib/venueFeatureEvidence";
import {
  EXPECTED_MAP_DATA_REVISION,
  MAP_DATA_REVISION,
  reportMapDataRevisionSkew,
} from "@/lib/mapDataRevision";

const OFFLINE_KEY_PREFIX = "venues_slim:v2";
/** London legacy path — kept for back-compat with existing caches and tests. */
export const SLIM_VENUES_PATH = "/data/venues_slim.json";

type SlimLoadEntry = {
  promise: Promise<SlimVenueLoadResult>;
  wire: SlimWire;
};

type SlimWire = {
  controller: AbortController;
  lifecycle: SlimLoadLifecycleState;
  nextHoldId: number;
};

const slimLoads = new Map<string, SlimLoadEntry>();

function offlineKeyForPath(path: string): string {
  return path === SLIM_VENUES_PATH
    ? OFFLINE_KEY_PREFIX
    : `${OFFLINE_KEY_PREFIX}:${path}`;
}

export type SlimVenue = {
  id: string;
  /** Reader-facing name, cleaned by the build (lib/curatedVenueName.mjs). */
  name: string;
  /** The dataset's own name when it differs from `name`; identity and search only. */
  sourceName?: string;
  lat: number;
  lng: number;
  cheapestPrice: number | null;
  fairPint?: FairPintEvidence;
  hasRecordedPrice?: boolean;
  estimate?: import("@/lib/priceTier").EstimatedPriceInput;
  cheapestPint?: string;
  measure?: string;
  /** Publisher named by the exact listed minimum price row. */
  priceSource?: string;
  /**
   * `YYYY-MM-DD` from build_slim_index's selected-row evidence contract:
   * docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings.
   * `priceAgeFor` reads an absent day as aging, never as fresh.
   */
  priceObservedAt?: string;
  /** Set by `rowsFromSlimPayload` when the listed figure expired. Never a current price. */
  oldListedPrice?: import("@/lib/priceTier").OldListedPrice;
  borough: string;
  /** Neighbourhood label for reader-facing area surfaces. */
  locality?: string;
  /**
   * Nearest-station TfL fare zone (1–6, occasionally 7–9 at the London edge).
   * Absent when no station was comparable — honestly unknown, never bucketed.
   */
  zone?: number;
  filterHints?: VenueFilterHints;
  /** Absent means pub, preserving existing payloads and offline caches. */
  kind?: VenueKind;
  legacyOsmBar?: true;
  /** Type-relative price band for famous non-pub venue anchors. */
  priceBand?: 0 | 1 | 2;
  anchorLabel?: string;
  anchorCourse?: FoodCategory;
  anchorObservedAt?: string;
  anchorSourceUrl?: string;
  /** A pub that left OpenStreetMap, served by id only so a stored reference names it. */
  retired?: true;
};

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isFilterHints(value: unknown): value is VenueFilterHints {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.searchText !== "string") return false;
  if (typeof row.amenities !== "object" || row.amenities === null) return false;
  if (typeof row.curation !== "object" || row.curation === null) return false;
  const amenities = row.amenities as Record<string, unknown>;
  const curation = row.curation as Record<string, unknown>;
  // Optional soft arrays (Wave C drink lens + Wave E cuisine tags).
  if (row.cuisineTags !== undefined && !isStringArray(row.cuisineTags))
    return false;
  if (row.drinkCategories !== undefined && !isStringArray(row.drinkCategories))
    return false;
  if (row.drinkBrands !== undefined && !isStringArray(row.drinkBrands))
    return false;
  if (row.drinkSubtypes !== undefined && !isStringArray(row.drinkSubtypes))
    return false;
  if (row.drinkText !== undefined && typeof row.drinkText !== "string")
    return false;
  for (const field of ["outdoorSeating", "beerGardenSource", "liveSportsSource", "dogsWelcome"] as const) {
    const value = row[field];
    if (value === undefined) continue;
    if (!isVenueFeatureObservation(value)) return false;
  }
  if (![amenities.darts, amenities.pool].every((value) => value === undefined || isBoolean(value))) return false;
  if (row.topShelf !== undefined && !isBoolean(row.topShelf)) return false;
  if (row.scraped !== undefined && !isBoolean(row.scraped)) return false;
  return (
    isBoolean(amenities.food) &&
    isBoolean(amenities.cocktails) &&
    isBoolean(amenities.beerGarden) &&
    (amenities.liveSports === undefined || isBoolean(amenities.liveSports)) &&
    isBoolean(amenities.nonAlcoholic) &&
    isBoolean(curation.nearWater) &&
    isBoolean(curation.hasStory) &&
    isBoolean(row.canonical)
  );
}

function hasValidAnchor(row: Record<string, unknown>): boolean {
  const hasAnyAnchor =
    row.anchorLabel !== undefined ||
    row.anchorCourse !== undefined ||
    row.anchorObservedAt !== undefined ||
    row.anchorSourceUrl !== undefined;
  if (row.legacyOsmBar !== undefined) {
    return (
      row.legacyOsmBar === true &&
      row.kind === "bar" &&
      typeof row.id === "string" &&
      /^venue-[a-z0-9]+$/.test(row.id) &&
      row.priceBand === undefined &&
      !hasAnyAnchor &&
      (row.cheapestPrice === null ||
        (typeof row.cheapestPrice === "number" &&
          row.cheapestPrice > 0 &&
          typeof row.priceSource === "string" &&
          row.priceSource.trim().length > 0 &&
          typeof row.priceObservedAt === "string" &&
          Number.isFinite(Date.parse(row.priceObservedAt))))
    );
  }
  // Presence records carry no price claim and therefore need no price anchor.
  // Partial anchor claims still fail the complete-provenance checks below.
  if (row.cheapestPrice === null && !hasAnyAnchor) return true;
  const courseOk =
    row.kind === "restaurant"
      ? isFoodCategory(row.anchorCourse)
      : row.anchorCourse === undefined || isFoodCategory(row.anchorCourse);
  const hasCompleteAnchor =
    courseOk &&
    typeof row.anchorLabel === "string" &&
    row.anchorLabel.trim().length > 0 &&
    typeof row.anchorObservedAt === "string" &&
    row.anchorObservedAt.trim().length > 0 &&
    typeof row.anchorSourceUrl === "string" &&
    row.anchorSourceUrl.trim().length > 0;

  return row.kind === "bar" || row.kind === "food" || row.kind === "restaurant"
    ? hasCompleteAnchor
    : !hasAnyAnchor || hasCompleteAnchor;
}

function isOldListedPrice(value: unknown): value is import("@/lib/priceTier").OldListedPrice {
  if (typeof value !== "object" || value === null) return false;
  const old = value as Record<string, unknown>;
  return typeof old.priceGbp === "number" && Number.isFinite(old.priceGbp) && old.priceGbp > 0 &&
    typeof old.observedAt === "string" && Number.isFinite(Date.parse(old.observedAt)) &&
    (old.publisher === null || typeof old.publisher === "string");
}

// A fare zone, when present, is a positive integer. Absent is fine.
function isOptionalFareZone(zone: unknown): boolean {
  return zone === undefined || (typeof zone === "number" && Number.isInteger(zone) && zone > 0);
}

function isOptionalPriceBand(band: unknown): boolean {
  return band === undefined || band === 0 || band === 1 || band === 2;
}

// Light runtime guard: a row must have a non-empty id + name, finite coords, a
// borough string, and a cheapestPrice that is either a finite number or null.
function isValidSlimVenue(value: unknown): value is SlimVenue {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || row.id.length === 0) return false;
  if (typeof row.name !== "string" || row.name.length === 0) return false;
  if (typeof row.borough !== "string") return false;
  if (typeof row.lat !== "number" || !Number.isFinite(row.lat)) return false;
  if (typeof row.lng !== "number" || !Number.isFinite(row.lng)) return false;
  const price = row.cheapestPrice;
  const priceOk =
    price === null || (typeof price === "number" && Number.isFinite(price));
  const localityOk =
    row.locality === undefined || typeof row.locality === "string";
  const zoneOk = isOptionalFareZone(row.zone);
  const kindOk = row.kind === undefined || isVenueKind(row.kind);
  const observedOk =
    row.priceObservedAt === undefined ||
    (typeof row.priceObservedAt === "string" && row.priceObservedAt.length > 0);
  const priceBandOk = isOptionalPriceBand(row.priceBand);
  return (
    priceOk &&
    (row.estimate === undefined || isSampledPintEstimate(row.estimate)) &&
    (row.priceSource === undefined || (typeof row.priceSource === "string" && row.priceSource.trim().length > 0)) &&
    observedOk &&
    localityOk &&
    zoneOk &&
    kindOk &&
    priceBandOk &&
    hasValidAnchor(row) &&
    (row.filterHints === undefined || isFilterHints(row.filterHints))
  );
}

// Normalise each surviving row to exactly the SlimVenue shape so no stray
// dataset field ever rides along into the client render path. Applied to BOTH
// the network payload and the IndexedDB fallback (a stored payload from an
// older build gets the same distrust as fresh JSON).
function normalizeRows(data: unknown): SlimVenue[] {
  if (!Array.isArray(data)) return [];
  return data.filter(isValidSlimVenue).map((venue) => ({
    id: venue.id,
    // A built or stored row carries its own sourceName, which wins.
    ...slimVenueNameFields(venue),
    lat: venue.lat,
    lng: venue.lng,
    cheapestPrice: venue.cheapestPrice,
    ...(venue.estimate ? { estimate: venue.estimate } : {}),
    ...(Array.isArray(venue.fairPint) && venue.fairPint.length === 3 ? { fairPint: venue.fairPint } : {}),
    ...(typeof venue.hasRecordedPrice === "boolean" ? { hasRecordedPrice: venue.hasRecordedPrice } : {}),
    ...(typeof venue.cheapestPint === "string" ? { cheapestPint: venue.cheapestPint } : {}),
    ...(typeof venue.measure === "string" ? { measure: venue.measure } : {}),
    ...(venue.priceSource !== undefined ? { priceSource: venue.priceSource } : {}),
    ...(venue.priceObservedAt !== undefined
      ? { priceObservedAt: venue.priceObservedAt }
      : {}),
    ...(isOldListedPrice(venue.oldListedPrice)
      ? { oldListedPrice: venue.oldListedPrice }
      : {}),
    borough: venue.borough,
    ...(venue.locality !== undefined ? { locality: venue.locality } : {}),
    ...(venue.zone !== undefined ? { zone: venue.zone } : {}),
    ...(venue.filterHints ? { filterHints: venue.filterHints } : {}),
    ...(venue.kind !== undefined ? { kind: venue.kind } : {}),
    ...(venue.legacyOsmBar === true ? { legacyOsmBar: true as const } : {}),
    ...(venue.priceBand !== undefined ? { priceBand: venue.priceBand } : {}),
    ...(venue.anchorLabel !== undefined
      ? { anchorLabel: venue.anchorLabel }
      : {}),
    ...(venue.anchorCourse !== undefined
      ? { anchorCourse: venue.anchorCourse }
      : {}),
    ...(venue.anchorObservedAt !== undefined
      ? { anchorObservedAt: venue.anchorObservedAt }
      : {}),
    ...(venue.anchorSourceUrl !== undefined
      ? { anchorSourceUrl: venue.anchorSourceUrl }
      : {}),
  }));
}

/**
 * Fetches a slim venue index from an explicit public path (client-side).
 * Malformed rows are filtered out so callers always get a clean SlimVenue[];
 * a non-array payload yields [] so the map degrades to "no pins" rather than
 * throwing.
 *
 * Offline: a complete load is mirrored to IndexedDB (fire-and-forget); if the
 * fetch itself fails, the last mirrored index for that path is returned
 * instead. A payload that dropped malformed rows is unavailable and is not
 * cached. Only when there is no fallback either does the original error
 * propagate. That preserves the pre-offline contract for callers that show a
 * load-error state.
 */
export type SlimVenueLoadOptions = {
  bypassInFlight?: boolean;
  /** Whether the read also skips the early warm. Defaults to `bypassInFlight`. */
  bypassEarlyWarm?: boolean;
  expectedRevision?: string;
  expectedPriceDatasetDigest?: string;
  /**
   * A self-contained pack (a whole index, never one shard of a manifest) whose
   * revision still disagrees after a cache-bypassed read is painted as served
   * rather than refused: one file cannot be mixed with itself, and an empty map
   * is worse than the previous deploy's pins. Either way the skew is reported.
   */
  acceptRevisionSkew?: boolean;
  /**
   * Told the served revision when a pack is refused for its revision alone, so
   * a caller holding a manifest can report it (lib/slimShards.ts).
   */
  onRevisionSkew?: (served: unknown) => void;
};

export type SlimVenueLoadResult = {
  rows: SlimVenue[];
  status: "ready" | "unavailable";
  /** The price snapshot (`d`) of the payload the rows were read from. */
  priceDatasetDigest?: string;
};

function directMonolithRequest(path: string): {
  path: string;
  options: SlimVenueLoadOptions;
} {
  if (MAP_DATA_REVISION === "local") return { path, options: {} };
  return {
    path: `${path}?v=${encodeURIComponent(MAP_DATA_REVISION)}`,
    options:
      EXPECTED_MAP_DATA_REVISION === undefined
        ? {}
        : { expectedRevision: EXPECTED_MAP_DATA_REVISION, acceptRevisionSkew: true },
  };
}

async function readSlimPayload(
  path: string,
  options: SlimVenueLoadOptions = {},
  wire?: SlimWire,
  cache: RequestCache = "default",
): Promise<unknown> {
  let earlyPayloadRejected = false;
  const early =
    cache === "no-store" || (options.bypassEarlyWarm ?? options.bypassInFlight)
      ? undefined
      : takeEarlyWarmJson(path);
  if (early) {
    if (wire) applySlimLoadEvent(path, wire, { type: "landed" });
    try {
      return await early;
    } catch {
      earlyPayloadRejected = true;
    }
  }
  if (wire) {
    applySlimLoadEvent(path, wire, { type: "reopen" });
    wire.controller.signal.throwIfAborted();
  }
  if (fairPintDrawPending()) await waitForFairPintDraw();
  wire?.controller.signal.throwIfAborted();
  const response = earlyPayloadRejected || cache === "no-store"
    ? await fetch(path, { cache: "no-store", signal: wire?.controller.signal, priority: "low" })
    : await fetch(path, { signal: wire?.controller.signal, priority: "low" });
  if (!response.ok) {
    discardBody(response);
    throw new Error(`HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (wire) applySlimLoadEvent(path, wire, { type: "landed" });
  return payload;
}

function rowsFromPayload(
  value: unknown,
  expectedRevision?: string,
): unknown[] | null {
  const rows = rowsFromSlimPayload(value);
  if (!rows) return null;
  if (expectedRevision === undefined) return rows;
  if (Array.isArray(value) || typeof value !== "object" || value === null) return null;
  const revision = (value as { revision?: unknown }).revision;
  return revision === expectedRevision ? rows : null;
}

function normalizedRowsFromPayload(
  value: unknown,
  expectedRevision?: string,
  expectedPriceDatasetDigest?: string,
): { rows: SlimVenue[]; complete: boolean } | null {
  if (expectedPriceDatasetDigest !== undefined &&
      (!value || typeof value !== "object" || Array.isArray(value) ||
        (value as { d?: unknown }).d !== expectedPriceDatasetDigest)) return null;
  const payloadRows = rowsFromPayload(value, expectedRevision);
  if (!payloadRows) return null;
  const rows = normalizeRows(payloadRows);
  return { rows, complete: rows.length === payloadRows.length };
}

/**
 * A payload refused ONLY for its revision: well formed, complete and non-empty
 * under any revision but the expected one. Null for anything else wrong with it.
 */
function revisionSkewedRows(
  value: unknown,
  expectedRevision?: string,
): { rows: SlimVenue[]; served: unknown } | null {
  if (expectedRevision === undefined) return null;
  const payload = normalizedRowsFromPayload(value, undefined);
  if (!payload?.complete || payload.rows.length === 0) return null;
  const served =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as { revision?: unknown }).revision
      : undefined;
  return served === expectedRevision ? null : { rows: payload.rows, served };
}

async function readOfflineFallback(
  offlineKey: string,
  expectedRevision?: string,
  expectedPriceDatasetDigest?: string,
): Promise<SlimVenue[] | null> {
  const stored = await offlineCache.get<unknown>(offlineKey);
  const payload = normalizedRowsFromPayload(stored, expectedRevision, expectedPriceDatasetDigest);
  return payload?.complete && payload.rows.length > 0 ? payload.rows : null;
}

function joinSlimLoad(
  path: string,
  options: SlimVenueLoadOptions,
): SlimLoadEntry {
  if (!options.bypassInFlight) {
    const inFlight = slimLoads.get(path);
    if (inFlight) return inFlight;
  }

  const wire: SlimWire = {
    controller: new AbortController(),
    lifecycle: INITIAL_SLIM_LOAD_LIFECYCLE,
    nextHoldId: 0,
  };
  const promise = loadSlimVenuesFromPathUnshared(path, options, wire);
  const entry: SlimLoadEntry = {
    promise,
    wire,
  };
  slimLoads.set(path, entry);
  void promise.then(
    () => applySlimLoadEvent(path, wire, { type: "settled" }),
    () => applySlimLoadEvent(path, wire, { type: "failed" }),
  );
  return entry;
}

export function loadSlimVenuesFromPathResult(
  path: string,
  options: SlimVenueLoadOptions = {},
): Promise<SlimVenueLoadResult> {
  const entry = joinSlimLoad(path, options);
  applySlimLoadEvent(path, entry.wire, { type: "rejoin" });
  return entry.promise;
}

export type SlimVenueLoadHold = {
  promise: Promise<SlimVenueLoadResult>;
  release: () => void;
};

export function retainSlimVenuesFromPath(
  path: string,
  options: SlimVenueLoadOptions = {},
): SlimVenueLoadHold {
  const entry = joinSlimLoad(path, options);
  const id = entry.wire.nextHoldId++;
  applySlimLoadEvent(path, entry.wire, { type: "hold", id });
  return {
    promise: entry.promise,
    release: () => applySlimLoadEvent(path, entry.wire, { type: "release", id }),
  };
}

function applySlimLoadEvent(path: string, wire: SlimWire, event: SlimLoadLifecycleEvent): void {
  const result = transitionSlimLoadLifecycle(wire.lifecycle, event);
  wire.lifecycle = result.state;
  for (const effect of result.effects) {
    switch (effect) {
      case "check-unread":
        queueMicrotask(() => applySlimLoadEvent(path, wire, { type: "check-unread" }));
        break;
      case "drop-entry":
        if (slimLoads.get(path)?.wire === wire) slimLoads.delete(path);
        break;
      case "abort":
        wire.controller.abort();
        break;
      default: {
        const unreachable: never = effect;
        return unreachable;
      }
    }
  }
}

export async function loadSlimVenuesFromPath(
  path: string,
  options: SlimVenueLoadOptions = {},
): Promise<SlimVenue[]> {
  const result = await loadSlimVenuesFromPathResult(path, options);
  return result.rows;
}

function offlineSnapshotIdentity(data: unknown): {
  revision: string | undefined;
  digest: string | undefined;
} {
  const identity = data && typeof data === "object" && !Array.isArray(data)
    ? data as { revision?: unknown; d?: unknown }
    : {};
  const revision = typeof identity.revision === "string" ? identity.revision : undefined;
  const digest = typeof identity.d === "string" && identity.d.length > 0 ? identity.d : undefined;
  return { revision, digest };
}

async function loadSlimVenuesFromPathUnshared(
  path: string,
  options: SlimVenueLoadOptions = {},
  wire?: SlimWire,
): Promise<SlimVenueLoadResult> {
  const offlineKey = offlineKeyForPath(path);
  try {
    let data: unknown = await readSlimPayload(path, options, wire);
    let payload = normalizedRowsFromPayload(data, options.expectedRevision, options.expectedPriceDatasetDigest);
    if (
      (options.expectedRevision !== undefined || options.expectedPriceDatasetDigest !== undefined) &&
      (!payload || !payload.complete)
    ) {
      data = await readSlimPayload(path, options, wire, "no-store");
      payload = normalizedRowsFromPayload(data, options.expectedRevision, options.expectedPriceDatasetDigest);
    }
    if (
      !payload ||
      ((options.expectedRevision !== undefined || options.expectedPriceDatasetDigest !== undefined) && !payload.complete)
    ) {
      const fallback = await readOfflineFallback(
        offlineKey,
        options.expectedRevision,
        options.expectedPriceDatasetDigest,
      );
      if (fallback) return { rows: omitClosedCuratedVenues(fallback), status: "ready" };
      const skewed = !payload ? revisionSkewedRows(data, options.expectedRevision) : null;
      if (skewed && options.acceptRevisionSkew && options.expectedPriceDatasetDigest === undefined) {
        reportMapDataRevisionSkew({
          asset: "index",
          outcome: "adopted",
          expected: options.expectedRevision,
          served: skewed.served,
        });
        // Never mirrored: the offline copy answers only the revision it was
        // asked for, and this one is somebody else's.
        return { rows: omitClosedCuratedVenues(skewed.rows), status: "ready" };
      }
      if (skewed) options.onRevisionSkew?.(skewed.served);
      return { rows: [], status: "unavailable" };
    }
    const { rows: parsedRows, complete } = payload;
    const rows = omitClosedCuratedVenues(parsedRows);
    const { revision, digest } = offlineSnapshotIdentity(data);
    if (complete && rows.length > 0) {
      const existing = digest ? null : await offlineCache.get<{ d?: unknown }>(offlineKey);
      if (digest || !existing?.d) {
        const stored = revision || digest
          ? { ...(revision ? { revision } : {}), ...(digest ? { d: digest } : {}), rows }
          : rows;
        void offlineCache.set(offlineKey, stored);
      }
    }
    return {
      rows,
      status: complete ? "ready" : "unavailable",
      ...(digest ? { priceDatasetDigest: digest } : {}),
    };
  } catch (error) {
    if (wire?.controller.signal.aborted) throw error;
    const fallback = await readOfflineFallback(
      offlineKey,
      options.expectedRevision,
      options.expectedPriceDatasetDigest,
    );
    if (fallback) return { rows: omitClosedCuratedVenues(fallback), status: "ready" };
    throw error;
  }
}

/**
 * London default loader — same contract as before multi-city routing.
 */
export async function loadSlimVenues(): Promise<SlimVenue[]> {
  const request = directMonolithRequest(SLIM_VENUES_PATH);
  return loadSlimVenuesFromPath(request.path, request.options);
}

/**
 * City-aware slim loader. Uses CityConfig.slimVenuesPath so non-London maps
 * hit `/data/cities/{id}/venues_slim.json` without 404ing on London paths.
 */
export async function loadSlimVenuesForCity(
  cityId: CityId | string | null | undefined = DEFAULT_CITY_ID,
): Promise<SlimVenue[]> {
  const city = getCity(cityId);
  const request = directMonolithRequest(city.slimVenuesPath);
  return loadSlimVenuesFromPath(request.path, request.options);
}

export function loadSlimVenuesForCityResult(
  cityId: CityId | string | null | undefined = DEFAULT_CITY_ID,
): Promise<SlimVenueLoadResult> {
  const city = getCity(cityId);
  const request = directMonolithRequest(city.slimVenuesPath);
  return loadSlimVenuesFromPathResult(request.path, request.options);
}

export async function loadNearbyPricedVenues(cityId: CityId): Promise<SlimVenueLoadResult> {
  if (cityId === DEFAULT_CITY_ID) {
    const { path, options } = directMonolithRequest(`/data/${LONDON_NEARBY_PRICES_FILE}`);
    const prices = await loadSlimVenuesFromPathResult(path, options).catch(() => null);
    if (prices?.status === "ready") return prices;
  }
  return loadSlimVenuesForCityResult(cityId);
}

export function retainSlimVenuesForCity(
  cityId: CityId | string | null | undefined = DEFAULT_CITY_ID,
): SlimVenueLoadHold {
  const city = getCity(cityId);
  const request = directMonolithRequest(city.slimVenuesPath);
  return retainSlimVenuesFromPath(request.path, request.options);
}
