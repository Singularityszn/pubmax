// Client-safe loaders for slim venue packs. README.md#venue-detail-index owns
// the generated files and their consumers.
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
import { discardBody } from "@/lib/responseBody";
import { takeEarlyWarmJson } from "@/lib/mapEarlyWarm";
import { getCity, type CityId, DEFAULT_CITY_ID } from "@/lib/cities";
import { LONDON_NEARBY_PRICES_FILE } from "@/lib/nearbyPricePack";
import type { FoodCategory } from "@/lib/food";
import { offlineCache } from "@/lib/offlineCache";
import type { VenueFilterHints, VenueKind } from "@/lib/venues";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { ShardManifest } from "@/lib/slimShardManifest";
import { isValidSlimVenue, normalizeRows } from "@/lib/normalizeSlimVenues";
import { classifySpatialShards } from "@/lib/slimSpatialGrid.mjs";
import { compactFairPintPayload } from "@/lib/slimListingPrices.mjs";
import type { FairPintEvidence } from "@/lib/fairPint";
import {
  INITIAL_SLIM_LOAD_LIFECYCLE,
  transitionSlimLoadLifecycle,
  type SlimLoadLifecycleEvent,
  type SlimLoadLifecycleState,
} from "@/lib/slimLoadLifecycle";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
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
  bundlePint?: true;
  estimate?: import("@/lib/priceTier").EstimatedPriceInput;
  cheapestPint?: string;
  measure?: string;
  /** Publisher named by the exact listed minimum price row. */
  priceSource?: string;
  /**
   * `YYYY-MM-DD` from build_slim_index's selected-row evidence contract:
   * docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings.
   */
  priceObservedAt?: string;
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
  expectedHash?: string;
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
  options: SlimVenueLoadOptions & { signal?: AbortSignal } = {},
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
  const signal = wire?.controller.signal ?? options.signal;
  signal?.throwIfAborted();
  const response = earlyPayloadRejected || cache === "no-store"
    ? await fetch(path, { cache: "no-store", signal, priority: "low" })
    : await fetch(path, { signal, priority: "low" });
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

export function normalizedRowsFromPayload(
  value: unknown,
  expectedRevision?: string,
  expectedPriceDatasetDigest?: string,
  expectedHash?: string,
): { rows: SlimVenue[]; complete: boolean } | null {
  if (expectedHash !== undefined &&
      (!value || typeof value !== "object" || Array.isArray(value) ||
        (value as { hash?: unknown }).hash !== expectedHash)) return null;
  if (expectedPriceDatasetDigest !== undefined &&
      (!value || typeof value !== "object" || Array.isArray(value) ||
        (value as { d?: unknown }).d !== expectedPriceDatasetDigest)) return null;
  const payloadRows = rowsFromPayload(value, expectedRevision);
  if (!payloadRows) return null;
  const rows = normalizeRows(payloadRows);
  return { rows, complete: rows.length === payloadRows.length };
}

// A slow phone link (200 ms RTT, 200 KB/s) takes about 1.2 s for the pack.
// Bound both headers and body, even when the transport ignores cancellation.
const GRID_PACK_DEADLINE_MS = 2_500;

// Match shardContentHash in the builder, including the codec and its field order.
// A reconstructed cell must earn the same cache key as a downloaded cell.
async function cellMatches(rows: SlimVenue[], expected: string): Promise<boolean> {
  const bytes = new TextEncoder().encode(JSON.stringify(compactFairPintPayload(rows)));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash, 0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("") === expected;
}

async function checkedGridCells(data: unknown, manifest: ShardManifest) {
  const { grid, priceDatasetDigest, shards } = manifest;
  if (!grid || !priceDatasetDigest || !data || typeof data !== "object" || !("d" in data) ||
      data.d !== priceDatasetDigest) return null;
  // Only the whole-index reader infers hasRecordedPrice from the bundle summary.
  const rows = rowsFromSlimPayload({ ...data, bundlePricesChecked: false });
  if (!rows?.every(isValidSlimVenue) || new Set(rows.map((row) => row.id)).size !== rows.length) return null;

  const groups = classifySpatialShards(rows, grid);
  const cells = new Map<string, SlimVenue[]>();
  for (const shard of shards) {
    const group = groups.get(shard.id);
    if (!group || group.venues.length !== shard.count || cells.has(shard.url)) return null;
    groups.delete(shard.id);
    cells.set(shard.url, group.venues);
  }
  if (groups.size) return null;
  const checks = await Promise.all(shards.map(({ url, rowsHash, core }) =>
    rowsHash ? cellMatches(cells.get(url)!, rowsHash) : core,
  ));
  return checks.every(Boolean) ? cells : null;
}

/** A wide view can consume the index only under its own manifest's identity. */
export async function loadSlimGridPack(path: string, manifest: ShardManifest) {
  const expected = manifest.revision;
  if (!expected || !globalThis.crypto?.subtle) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      controller.abort();
    }, GRID_PACK_DEADLINE_MS);
  });
  const read = (cache: RequestCache) => Promise.race([
    readSlimPayload(path, { bypassEarlyWarm: true, signal: controller.signal }, undefined, cache),
    deadline,
  ]);
  const matches = (data: unknown) =>
    data !== null && typeof data === "object" && "revision" in data && data.revision === expected;
  try {
    let data = await read("default");
    if (!data) return null;
    if (!matches(data)) {
      const first = data;
      data = await read("no-store").catch(() => null);
      if (!matches(data)) {
        const skew = revisionSkewedRows(data ?? first, expected);
        if (skew) reportMapDataRevisionSkew({ asset: "index", outcome: "refused", expected, served: skew.served });
        return null;
      }
    }
    return await Promise.race([checkedGridCells(data, manifest), deadline]);
  } finally {
    clearTimeout(timer);
  }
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

/** Whether a read must match a revision, a price snapshot or a content hash. */
function checksIdentity(options: SlimVenueLoadOptions): boolean {
  return options.expectedRevision !== undefined ||
    options.expectedPriceDatasetDigest !== undefined || options.expectedHash !== undefined;
}

function servedHash(value: unknown): unknown {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as { hash?: unknown }).hash
    : undefined;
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

async function loadSlimVenuesFromPath(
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

export function mirrorSlimRows(path: string, rows: SlimVenue[], revision?: string, digest?: string) {
  const stored = revision || digest
    ? { ...(revision ? { revision } : {}), ...(digest ? { d: digest } : {}), rows }
    : rows;
  void offlineCache.set(offlineKeyForPath(path), stored);
}

// A hash names a cell's rows under any snapshot, so its manifest names the snapshot.
function snapshotCheck(options: SlimVenueLoadOptions) {
  const digest = options.expectedPriceDatasetDigest;
  return options.expectedHash === undefined ? { expectedSnapshot: digest } : { namedSnapshot: digest };
}

async function loadSlimVenuesFromPathUnshared(
  path: string,
  options: SlimVenueLoadOptions = {},
  wire?: SlimWire,
): Promise<SlimVenueLoadResult> {
  const offlineKey = offlineKeyForPath(path);
  const checked = checksIdentity(options);
  const { expectedSnapshot, namedSnapshot } = snapshotCheck(options);
  try {
    let data: unknown = await readSlimPayload(path, options, wire);
    let payload = normalizedRowsFromPayload(data, options.expectedRevision, expectedSnapshot, options.expectedHash);
    if (
      checked &&
      (!payload || !payload.complete)
    ) {
      // A shared cache can return the same stale body even when the browser skips its cache.
      // Keep the content key for normal reads and separate the retry by deployment.
      const retryPath = options.expectedHash && servedHash(data) !== options.expectedHash
        ? `${path}${path.includes("?") ? "&" : "?"}v=${encodeURIComponent(MAP_DATA_REVISION)}`
        : path;
      data = await readSlimPayload(retryPath, options, wire, "no-store");
      payload = normalizedRowsFromPayload(data, options.expectedRevision, expectedSnapshot, options.expectedHash);
    }
    if (
      !payload ||
      (checked && !payload.complete)
    ) {
      const fallback = await readOfflineFallback(
        offlineKey,
        options.expectedRevision,
        expectedSnapshot,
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
      else if (!payload && options.expectedHash !== undefined) options.onRevisionSkew?.(servedHash(data));
      return { rows: [], status: "unavailable" };
    }
    const { rows: parsedRows, complete } = payload;
    const rows = omitClosedCuratedVenues(parsedRows);
    const served = offlineSnapshotIdentity(data);
    const { revision } = served;
    const digest = namedSnapshot ?? served.digest;
    if (complete && rows.length > 0) {
      const existing = digest ? null : await offlineCache.get<{ d?: unknown }>(offlineKey);
      if (digest || !existing?.d) {
        mirrorSlimRows(path, rows, revision, digest);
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
      expectedSnapshot,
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
