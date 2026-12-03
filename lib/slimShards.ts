// Client-side loader that transparently resolves the SLIM venue index's shards.
//
// #315 grew venues_slim.json to ~805 KB by adding Outer-London presence pins.
// scripts/build_slim_index.mjs now emits, alongside the monolithic file:
//   • venues_slim.manifest.json — shard -> { url, bbox, count } (tiny, eager)
//   • venues_slim.core.json     — the central compatibility cell
//   • venues_slim.cell.*.json   - lazy location cells
//
// The MAP is the only true first-paint surface, so it loads the viewport first,
// starts one neighbouring grid ring after pins settle, and pulls another cell
// only when needed.
// Everything is one code path: consumers hold a loader from
// createSlimShardLoader() and call initial()/inBounds()/nearPoint()/all(); the
// loader hides fetching, dedup, offline mirroring, and the non-sharded
// fallback for cities that ship a single file (no manifest).
//
// Degradation: a shard fetch that fails with no offline mirror yields [] and is
// NOT marked loaded, so the next moveend / near-me retries it. The map keeps
// working with whatever shards did load. Stale-while-revalidate `/data/*.json`
// handling in public/sw.js covers every shard URL (see its strategy table).

import { discardBody } from "@/lib/responseBody";
import { takeEarlyWarmJson } from "@/lib/mapEarlyWarm";
import { getCity, type CityId, DEFAULT_CITY_ID } from "@/lib/cities";
import { offlineCache } from "@/lib/offlineCache";
import { loadSlimVenuesFromPathResult, type SlimVenue } from "@/lib/venuesSlim";
import { WALKABLE_RADIUS_KM } from "@/lib/nearMeAnswer";
import {
  EXPECTED_MAP_DATA_REVISION,
  MAP_DATA_REVISION,
  reportMapDataRevisionSkew,
} from "@/lib/mapDataRevision";

/** [minLng, minLat, maxLng, maxLat] — GeoJSON bbox order (matches the build). */
export type ShardBbox = [number, number, number, number];

export type ShardEntry = {
  id: string;
  core: boolean;
  url: string;
  count: number;
  bbox: ShardBbox;
  partition?: "borough" | "kind" | "grid";
  borough?: string;
};

export type ShardManifest = {
  version: number;
  revision?: string;
  priceDatasetDigest?: string;
  grid?: { originLat: number; originLon: number; latStep: number; lonStep: number };
  shards: ShardEntry[];
};

/** A map viewport as edges (west/east longitude, south/north latitude). */
export type MapBounds = {
  west: number;
  south: number;
  east: number;
  north: number;
};

type SlimShardLoadResult = {
  rows: SlimVenue[];
  status: "ready" | "unavailable";
  priceDatasetDigest?: string;
};

const LEGACY_SHARD_MANIFEST_VERSION = 1;
const SPATIAL_SHARD_MANIFEST_VERSION = 2;
// --- pure geometry + manifest validation (unit-tested) -----------------------

function isBbox(value: unknown): value is ShardBbox {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function isGrid(value: unknown): value is ShardManifest["grid"] {
  if (typeof value !== "object" || value === null) return false;
  const grid = value as Record<string, unknown>;
  return ["originLat", "originLon", "latStep", "lonStep"].every(
    (key) => typeof grid[key] === "number" && Number.isFinite(grid[key]),
  );
}

function parseShardEntry(value: unknown): ShardEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const shard = value as Record<string, unknown>;
  if (typeof shard.id !== "string" || !shard.id) return null;
  if (typeof shard.url !== "string" || !shard.url) return null;
  if (typeof shard.count !== "number" || typeof shard.core !== "boolean" || !isBbox(shard.bbox)) return null;
  if (shard.partition !== undefined && shard.partition !== "borough"
    && shard.partition !== "kind" && shard.partition !== "grid") return null;
  if (shard.partition === "borough" && typeof shard.borough !== "string") return null;
  if ((shard.partition === "kind" || shard.partition === "grid") && shard.borough !== undefined) return null;

  return {
    id: shard.id,
    core: shard.core,
    url: shard.url,
    count: shard.count,
    bbox: shard.bbox,
    ...(shard.partition !== undefined ? { partition: shard.partition } : {}),
    ...(typeof shard.borough === "string" ? { borough: shard.borough } : {}),
  };
}

/** Parse an unknown payload into a ShardManifest, or null if malformed. */
export function parseShardManifest(
  value: unknown,
  expectedVersion?: number,
  expectedRevision?: string,
): ShardManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.version !== "number" ||
    !Number.isInteger(obj.version) ||
    (obj.version !== LEGACY_SHARD_MANIFEST_VERSION &&
      obj.version !== SPATIAL_SHARD_MANIFEST_VERSION) ||
    (expectedVersion !== undefined && obj.version !== expectedVersion)
  ) {
    return null;
  }
  if (
    (obj.revision !== undefined &&
      (typeof obj.revision !== "string" || obj.revision.length === 0)) ||
    (expectedRevision !== undefined && obj.revision !== expectedRevision)
  ) {
    return null;
  }
  if (!Array.isArray(obj.shards)) return null;
  const shards: ShardEntry[] = [];
  for (const raw of obj.shards) {
    const shard = parseShardEntry(raw);
    if (!shard) return null;
    shards.push(shard);
  }
  if (obj.grid !== undefined && !isGrid(obj.grid)) return null;
  return {
    version: obj.version,
    ...(typeof obj.revision === "string" ? { revision: obj.revision } : {}),
    ...(typeof obj.priceDatasetDigest === "string" && /^[A-Za-z0-9_-]{22}$/.test(obj.priceDatasetDigest) ? { priceDatasetDigest: obj.priceDatasetDigest } : {}),
    ...(obj.grid ? { grid: obj.grid } : {}),
    shards,
  };
}

/** Does a shard bbox overlap the viewport bounds? (inclusive edges) */
export function bboxIntersects(bbox: ShardBbox, bounds: MapBounds): boolean {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  return (
    minLng <= bounds.east &&
    maxLng >= bounds.west &&
    minLat <= bounds.north &&
    maxLat >= bounds.south
  );
}

/** Is a point inside a shard bbox? */
export function bboxContainsPoint(bbox: ShardBbox, lat: number, lng: number): boolean {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  return lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat;
}

const METRES_PER_DEGREE_LAT = 111_320;

function boundsForRadius(lat: number, lng: number, radiusKm: number): MapBounds {
  const radiusMetres = Math.max(0, radiusKm) * 1_000;
  const latitudeDelta = radiusMetres / METRES_PER_DEGREE_LAT;
  const longitudeDelta = radiusMetres / (
    METRES_PER_DEGREE_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 0.01)
  );
  return {
    west: lng - longitudeDelta,
    south: Math.max(-90, lat - latitudeDelta),
    east: lng + longitudeDelta,
    north: Math.min(90, lat + latitudeDelta),
  };
}

/** Non-core shards whose bbox intersects the viewport. */
export function shardsForBounds(
  manifest: ShardManifest,
  bounds: MapBounds,
  ring = 0,
  includeCore = false,
): ShardEntry[] {
  const grid = manifest.grid;
  const padLat = grid && Number.isFinite(ring) ? Math.max(0, ring) * grid.latStep : 0;
  const padLng = grid && Number.isFinite(ring) ? Math.max(0, ring) * grid.lonStep : 0;
  const padded = {
    west: bounds.west - padLng,
    south: bounds.south - padLat,
    east: bounds.east + padLng,
    north: bounds.north + padLat,
  };
  return manifest.shards.filter(
    (s) => (includeCore || !s.core) && bboxIntersects(s.bbox, padded),
  );
}

/**
 * Has every shard that could hold a venue inside `bounds` already loaded?
 *
 * The counter-question to `shardsForBounds`: that one asks what to FETCH, this
 * one asks whether a figure derived from the loaded pins is the whole truth for
 * that patch of the map. Core counts too - a bbox that only core covers is
 * complete the moment core lands.
 */
export function boundsCoveredByLoadedShards(
  manifest: ShardManifest,
  loadedShardUrls: ReadonlySet<string>,
  bounds: MapBounds,
): boolean {
  return manifest.shards
    .filter((shard) => bboxIntersects(shard.bbox, bounds))
    .every((shard) => loadedShardUrls.has(shard.url));
}

/**
 * The shard a point falls in. Prefers core when its bbox contains the point;
 * otherwise picks the containing outer shard when one exists.
 */
export function shardForPoint(
  manifest: ShardManifest,
  lat: number,
  lng: number,
): ShardEntry | null {
  const core = manifest.shards.find(
    (s) => s.core && bboxContainsPoint(s.bbox, lat, lng),
  );
  if (core) return core;

  const outer = manifest.shards.filter(
    (s) => !s.core && s.partition !== "kind",
  );
  const containing = outer.filter((s) => bboxContainsPoint(s.bbox, lat, lng));
  const pool = containing.length > 0 ? containing : [];
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0] ?? null;
  let best: ShardEntry | null = null;
  let bestDist = Infinity;
  for (const s of pool) {
    const cLng = (s.bbox[0] + s.bbox[2]) / 2;
    const cLat = (s.bbox[1] + s.bbox[3]) / 2;
    const d = (cLng - lng) ** 2 + (cLat - lat) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

// Snapshot-qualified cell reads and the guessed core read, shared by every
// loader (the map's and the fair-pint card's). A read is numbered when its
// fetch takes a slot, so a Retry retires the reads fetching but unanswered when
// it began, and every read queued behind them. A read that answered, one that
// started after the Retry, or one queued only behind such reads is shared by
// every loader. A snapshot read that reuses the guessed core is shared only
// while that guessed read is.
type ShardSlot = { started?: number };
type SharedSpatialRead = {
  result: Promise<SlimShardLoadResult>;
  slot: ShardSlot;
  queuedBehind: ReadonlySet<number>;
  reusing: { current?: SharedSpatialRead | undefined };
  ready: boolean;
};
const spatialReads = new WeakMap<typeof fetch, Map<string, SharedSpatialRead>>();
let spatialReadsStarted = 0;
let spatialReadsRetiredThrough = 0;

function sharedAfterRetry(read: SharedSpatialRead): boolean {
  if (read.ready) return true;
  if (read.reusing.current) return sharedAfterRetry(read.reusing.current);
  if (read.slot.started !== undefined) return read.slot.started > spatialReadsRetiredThrough;
  for (const started of read.queuedBehind) if (started <= spatialReadsRetiredThrough) return false;
  return true;
}

// --- stateful per-city loader ------------------------------------------------

const MANIFEST_OFFLINE_PREFIX = "venues_slim_manifest:v2";

function manifestPathFor(slimVenuesPath: string): string {
  return slimVenuesPath.replace(/\.json$/, ".manifest.json");
}

function manifestRequestPath(path: string): string {
  if (MAP_DATA_REVISION === "local") return path;
  return `${path}?v=${encodeURIComponent(MAP_DATA_REVISION)}`;
}

// A shard is keyed by the revision of the pack it belongs to: the baked one,
// or the one an adopted manifest names, so a skewed pack never reads a cache
// entry filed under the other revision.
function shardRequestPath(path: string, revision: string = MAP_DATA_REVISION): string {
  if (revision === "local") return path;
  return `${path}?v=${encodeURIComponent(revision)}`;
}

/** Guessed core shard URL for a city's slim index (London: venues_slim.core.json). */
function guessedCoreShardUrl(slimVenuesPath: string): string {
  return slimVenuesPath.replace(/\.json$/, ".core.json");
}

export type SlimShardLoader = {
  /** Compatibility read for consumers that need the central shard. */
  core(): Promise<SlimVenue[]>;
  /**
   * Venues from location shards intersecting `bounds` not yet delivered.
   * Includes cached rows still held by another request. Never throws.
   */
  inBounds(bounds: MapBounds, ring?: number): Promise<SlimVenue[]>;
  /** First map read: viewport cells, or the legacy core. */
  initial(bounds: MapBounds): Promise<SlimVenue[]>;
  initialResult(bounds: MapBounds): Promise<SlimShardLoadResult>;
  /**
   * Return all rows from location shards intersecting `radiusKm`, including
   * cached rows on repeated or overlapping queries. The default radius is
   * WALKABLE_RADIUS_KM. After one retry, status reports whether every required
   * shard loaded. Partial rows must not establish a nearby cheapest winner.
   */
  nearPoint(lat: number, lng: number, radiusKm?: number): Promise<SlimShardLoadResult>;
  /** Every shard (for by-id / whole-index consumers). */
  all(): Promise<SlimVenue[]>;
  /**
   * Whether every shard that could hold a venue inside `bounds` has loaded, so
   * a count taken over the loaded pins is complete for that patch. TRI-STATE:
   * `null` while the manifest has not answered, because "we cannot tell yet"
   * is not "incomplete" and neither is it a figure anybody may print.
   */
  coverageComplete(bounds: MapBounds): boolean | null;
  /**
   * Has a read already handed over the rows of every shard that could hold a
   * venue inside `bounds`? Stricter than `coverageComplete`: a shard is loaded
   * the moment its file lands, but its rows reach a caller only when the read
   * that asked for it finishes. A figure counted from held rows waits for this.
   */
  rowsDelivered(bounds: MapBounds): boolean;
  /** How many reads have handed rows over. A caller that stores this with the rows knows when it holds them all. */
  deliveryCount(): number;
};

export type SlimShardViewportLoadKind = "target" | "refresh";

export function openingLocationCancellationAfterAttempt({
  openingLocationResolved,
  openingLocationCancelledBeforeResolution,
}: {
  openingLocationResolved: boolean;
  openingLocationCancelledBeforeResolution: boolean;
}): boolean {
  return (
    openingLocationCancelledBeforeResolution || !openingLocationResolved
  );
}

export function resolveInitialSlimShardLifecycle<Viewport>({
  openingLocationResolved,
  openingLocationCancelled,
  openingLocationSettled,
  deferInitialSpatialLoad,
  initialMapView,
  openingLoadViewport,
}: {
  openingLocationResolved: boolean;
  openingLocationCancelled: boolean;
  openingLocationSettled: boolean;
  deferInitialSpatialLoad: boolean;
  initialMapView: Viewport;
  openingLoadViewport: Viewport;
}): { ready: boolean; viewport: Viewport } {
  return {
    ready:
      deferInitialSpatialLoad ||
      (openingLocationCancelled
        ? openingLocationSettled
        : openingLocationResolved),
    viewport:
      deferInitialSpatialLoad || openingLocationCancelled
        ? initialMapView
        : openingLoadViewport,
  };
}

/**
 * The lowest zoom at which a VIEWPORT still names a place, derived from the
 * span ceiling above rather than typed beside it.
 *
 * Web Mercator puts 360 degrees of longitude across `256 * 2^zoom` pixels, so a
 * 390px phone spans `SHARD_READ_MAX_SPAN_DEGREES` at zoom 8.1. Rounding down to
 * 8 keeps every legitimate city view (London opens at zoom 12+) and refuses
 * every country-scale one. The two rules are one rule read two ways: this one
 * over the viewport a read starts from, `boundsNameNowhere` over the bounds a
 * settled camera reports.
 */
export const SHARD_READ_MIN_ZOOM = 8;

/**
 * A viewport that names nowhere, so nothing spatial may be read from it.
 *
 * The map once held a placeholder (centre [0, 0] at zoom 0) while the opening
 * location question was open. Turned into bounds it was the whole WORLD, and
 * the first-visit shard read took it literally: a cold `/map` on a phone asked
 * for 163 of London's 244 cells - the entire city - before the map was
 * interactive, for a screen covering about four kilometres. The canvas now
 * holds the city view instead, and any such world view still falls under the
 * zoom floor below.
 */
export function viewportNamesNowhere(viewport: {
  center: [number, number];
  zoom: number;
}): boolean {
  // A country-wide viewport names no place, and a RESTORED session is how one
  // arrives. Measured on a warm `/map` whose saved session held
  // `zoom 4.9` over the middle of Britain: the opening read asked for 243
  // shard cells in the first second, before anything had painted, against a
  // route ceiling of 160 requests. The camera is untouched by this — the
  // reader still opens where they left off — but the shard read is about a
  // PLACE, and a view this wide has none. Below this zoom no pin can paint
  // (PIN_MIN_ZOOM is 12), so the cells the read would fetch draw nothing.
  return viewport.zoom < SHARD_READ_MIN_ZOOM;
}

/**
 * The widest a shard read's bounds may be before they name no place either.
 *
 * A phone viewport of a city is small: the London opening view at 390x844 spans
 * about 0.07 degrees of longitude. This ceiling is an order of magnitude wider
 * than that, so every legitimate city view passes and only country-scale bounds
 * are refused.
 */
export const SHARD_READ_MAX_SPAN_DEGREES = 2;

/**
 * Bounds that name no place, the counterpart to {@link viewportNamesNowhere}.
 *
 * That guard catches a viewport below the zoom a place needs. It cannot catch
 * the other way a read ends up about nowhere, and #1354's sweep found it: MapLibre reports its own
 * `maxBounds` as the visible bounds before the camera has settled on the city,
 * so a cold /map briefly says it is looking at the whole United Kingdom
 * (-7.99 to 1.19, 49.8 to 61.0). That is a real centre at a real zoom, so the
 * viewport guard passes it, and a read taken from it asked for all 244
 * London cells - the entire city, twice, before the map was interactive.
 *
 * The rule is the same one, applied to the bounds rather than the viewport: a
 * read is about a place, and a view spanning a country has none.
 */
export function boundsNameNowhere(
  bounds: MapBounds,
  maxSpanDegrees: number = SHARD_READ_MAX_SPAN_DEGREES,
): boolean {
  const lngSpan = Math.abs(bounds.east - bounds.west);
  const latSpan = Math.abs(bounds.north - bounds.south);
  if (!Number.isFinite(lngSpan) || !Number.isFinite(latSpan)) return true;
  return lngSpan > maxSpanDegrees || latSpan > maxSpanDegrees;
}

/**
 * The viewport the OPENING shard read may use.
 *
 * A viewport that names nowhere is answered with the city's own default view,
 * which is where the camera lands the moment the location question resolves to
 * no. Never that viewport itself: a read is about a place, and it has none.
 */
export function openingLoadViewportFor<
  Viewport extends { center: [number, number]; zoom: number },
>(viewport: Viewport, cityView: Viewport): Viewport {
  return viewportNamesNowhere(viewport) ? cityView : viewport;
}

/**
 * How far past the settled viewport each shard lane reaches.
 *
 * The viewport is loaded on the caller's turn; the ring around it waits for
 * idle time. Captain's law: the map a reader is looking at loads first, and
 * the sides fill in afterwards.
 */
export const VIEWPORT_SHARD_RING = 0;
export const NEIGHBOUR_SHARD_RING = 1;

type SlimShardViewportTiming = {
  requestIdleCallback?: (
    callback: IdleRequestCallback,
    options?: IdleRequestOptions,
  ) => number;
  setTimeout(callback: () => void, delay: number): unknown;
};

/**
 * Start the settled target viewport on the caller's turn. Only later ring
 * refreshes may wait for idle time, with the existing timeout fallback.
 */
export function scheduleSlimShardViewportLoad(
  load: () => void,
  kind: SlimShardViewportLoadKind,
  timing: SlimShardViewportTiming = window,
): void {
  if (kind === "target") {
    load();
    return;
  }
  if (typeof timing.requestIdleCallback === "function") {
    timing.requestIdleCallback(load, { timeout: 3_000 });
  } else {
    timing.setTimeout(load, 1_000);
  }
}

export function scheduleSlimShardRingLoads(
  loadViewport: () => void,
  loadNeighbour: () => void,
  timing: SlimShardViewportTiming = window,
): void {
  loadViewport();
  scheduleSlimShardViewportLoad(loadNeighbour, "refresh", timing);
}

/**
 * Build a loader bound to one city. Fetches (and offline-mirrors) the manifest
 * once; on a manifest miss (a city that still ships a single slim file) it
 * degrades to loading that whole file as "core", with inBounds/nearPoint
 * returning [] — exactly today's non-sharded behaviour.
 *
 * `bypassInFlight` is for a loader built by a Retry. It joins no read that was
 * fetching but unanswered when it was built, nor one queued behind such a read.
 */
export function createSlimShardLoader(
  cityId: CityId | string | null | undefined = DEFAULT_CITY_ID,
  options: { bypassInFlight?: boolean; deferSpatial?: boolean } = {},
): SlimShardLoader {
  const city = getCity(cityId);
  if (options.bypassInFlight) spatialReadsRetiredThrough = spatialReadsStarted;
  const slimVenuesPath = city.slimVenuesPath;
  const manifestPath = manifestPathFor(slimVenuesPath);
  const manifestOfflineKey = `${MANIFEST_OFFLINE_PREFIX}:${manifestPath}`;
  const expectedManifestVersion =
    manifestPath === "/data/venues_slim.manifest.json"
      ? SPATIAL_SHARD_MANIFEST_VERSION
      : LEGACY_SHARD_MANIFEST_VERSION;

  let manifestPromise: Promise<ShardManifest | null> | null = null;
  // Settled manifest snapshot, so coverage can be answered without awaiting.
  let manifestAnswered = false;
  let settledManifest: ShardManifest | null = null;
  let manifestRevisionRejected = false;
  // The revision every shard must carry, and the one its `?v=` key names. The
  // baked revision until a manifest that disagrees with it is adopted.
  let packRevision: string | undefined = EXPECTED_MAP_DATA_REVISION;
  let packRequestRevision: string = MAP_DATA_REVISION;
  // A city with no manifest ships one file, so loading it covers everything.
  let wholeIndexLoaded = false;
  // request path -> in-flight/settled fetch of that shard's venues.
  const shardPromises = new Map<string, Promise<SlimShardLoadResult>>();
  // request path -> the revision a read was refused for, until it is reported.
  const shardSkews = new Map<string, { served: unknown }>();
  // Successful fetches establish coverage before their caller returns rows.
  const loadedUrls = new Set<string>();
  const deliveredShardKeys = new Set<string>();

  function shardKey(url: string): string {
    const requestPath = shardRequestPath(url, packRequestRevision);
    const digest = settledManifest?.priceDatasetDigest;
    return digest ? `${requestPath}#${digest}` : requestPath;
  }

  let deliveries = 0;
  function deliverRows(
    shards: Pick<ShardEntry, "url">[],
    results: SlimShardLoadResult[],
  ): SlimVenue[] {
    deliveries += 1;
    return results.flatMap((result, index) => {
      const shard = shards[index];
      if (shard && result.status === "ready") deliveredShardKeys.add(shardKey(shard.url));
      return result.rows;
    });
  }

  function revisionMatches(parsed: ShardManifest): boolean {
    return (
      EXPECTED_MAP_DATA_REVISION === undefined ||
      parsed.revision === EXPECTED_MAP_DATA_REVISION
    );
  }

  // A well-formed manifest that names another revision, after a cache-bypassed
  // read, is the pack the server holds: around a deploy that is the previous
  // or the next revision, and refusing it left the map with no pins at all.
  // Its shards are then held to ITS revision, so a mixed pack is still refused.
  // Only a manifest that NAMES its revision can be adopted: one with none
  // would leave its shards unchecked, free to mix any revision.
  function adoptable(parsed: ShardManifest | null): parsed is ShardManifest & { revision: string } {
    return typeof parsed?.revision === "string";
  }

  function adoptSkewedManifest(parsed: ShardManifest & { revision: string }): ShardManifest {
    packRevision = parsed.revision;
    packRequestRevision = parsed.revision;
    manifestRevisionRejected = false;
    // Whatever loaded before adoption (the core guessed under the baked
    // revision) belongs to another pack; forget it so the adopted pack's own
    // shards are read in its place and coverage is not claimed for a mix.
    loadedUrls.clear();
    reportMapDataRevisionSkew({
      asset: "manifest",
      outcome: "adopted",
      expected: EXPECTED_MAP_DATA_REVISION,
      served: parsed.revision,
    });
    return parsed;
  }

  function servedRevision(payload: unknown): unknown {
    return typeof payload === "object" && payload !== null
      ? (payload as { revision?: unknown }).revision
      : undefined;
  }

  // Keep shard reads below the local HTTP connection budget. Every loader
  // operation shares these slots, including queued reads in shardPromises.
  const shardReadLimit = 4;
  const activeShardReads = new Set<number>();
  const queuedShardReads: Array<{ key: string; start: () => void }> = [];
  const queuedForegroundShardReads: typeof queuedShardReads = [];

  async function readShardWithSlot(
    path: string,
    readOptions: Parameters<typeof loadSlimVenuesFromPathResult>[1],
    foreground: boolean,
    key: string,
    slot: ShardSlot = {},
  ): Promise<SlimShardLoadResult> {
    let started = 0;
    await new Promise<void>((resolve) => {
      const start = () => {
        started = slot.started = ++spatialReadsStarted;
        activeShardReads.add(started);
        resolve();
      };
      if (activeShardReads.size < shardReadLimit) start();
      else (foreground ? queuedForegroundShardReads : queuedShardReads).push({ key, start });
    });
    try {
      return await loadSlimVenuesFromPathResult(path, readOptions);
    } finally {
      activeShardReads.delete(started);
      (queuedForegroundShardReads.shift() ?? queuedShardReads.shift())?.start();
    }
  }

  async function fetchManifest(): Promise<ShardManifest | null> {
    try {
      let payload: unknown;
      let earlyPayloadRejected = false;
      const early = options.bypassInFlight
        ? undefined
        : takeEarlyWarmJson(manifestPath);
      if (early) {
        try {
          payload = await early;
        } catch {
          payload = undefined;
          earlyPayloadRejected = true;
        }
      }
      if (payload === undefined) {
        const response = earlyPayloadRejected
          ? await fetch(manifestRequestPath(manifestPath), { cache: "no-store" })
          : await fetch(manifestRequestPath(manifestPath));
        if (!response.ok) {
          discardBody(response);
          throw new Error(`HTTP ${response.status}`);
        }
        payload = await response.json();
      }
      let wellFormed = parseShardManifest(payload, expectedManifestVersion);
      let parsed = wellFormed && revisionMatches(wellFormed) ? wellFormed : null;
      const retry =
        !parsed &&
        (wellFormed !== null || expectedManifestVersion === SPATIAL_SHARD_MANIFEST_VERSION);
      if (retry && !earlyPayloadRejected) {
        try {
          const response = await fetch(manifestRequestPath(manifestPath), {
            cache: "no-store",
          });
          if (response.ok) {
            const freshPayload: unknown = await response.json();
            const fresh = parseShardManifest(freshPayload, expectedManifestVersion);
            if (fresh) {
              payload = freshPayload;
              wellFormed = fresh;
              parsed = revisionMatches(fresh) ? fresh : null;
            }
          } else {
            discardBody(response);
          }
        } catch {
          // The first answer still stands.
        }
      }
      if (parsed) {
        void offlineCache.set(manifestOfflineKey, parsed);
        manifestRevisionRejected = false;
        return parsed;
      }
      if (adoptable(wellFormed)) return adoptSkewedManifest(wellFormed);
      if (expectedManifestVersion === SPATIAL_SHARD_MANIFEST_VERSION) {
        manifestRevisionRejected = true;
        reportMapDataRevisionSkew({
          asset: "manifest",
          outcome: "refused",
          expected: EXPECTED_MAP_DATA_REVISION,
          served: servedRevision(payload),
        });
      }
      return null;
    } catch {
      const stored = await offlineCache.get<unknown>(manifestOfflineKey);
      const wellFormed = parseShardManifest(stored, expectedManifestVersion);
      if (wellFormed && revisionMatches(wellFormed)) return wellFormed;
      // Only a manifest that once matched is ever mirrored, so a stored one
      // that disagrees is the previous deploy's, with its shards mirrored
      // under its own revision beside it.
      if (adoptable(wellFormed)) return adoptSkewedManifest(wellFormed);
      if (
        stored !== null &&
        stored !== undefined &&
        expectedManifestVersion === SPATIAL_SHARD_MANIFEST_VERSION
      ) {
        manifestRevisionRejected = true;
        reportMapDataRevisionSkew({
          asset: "manifest",
          outcome: "refused",
          expected: EXPECTED_MAP_DATA_REVISION,
          served: servedRevision(stored),
        });
      } else if (
        (stored === null || stored === undefined) &&
        expectedManifestVersion === SPATIAL_SHARD_MANIFEST_VERSION &&
        EXPECTED_MAP_DATA_REVISION !== undefined &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        // Online, with no stored copy, the read itself failed. A service
        // worker from before skewed packs reached the page answers a skewed
        // manifest with a network error, so this is the only trace it leaves.
        reportMapDataRevisionSkew({
          asset: "manifest",
          outcome: "unread",
          expected: EXPECTED_MAP_DATA_REVISION,
          served: undefined,
        });
      }
      return null;
    }
  }

  function manifest(): Promise<ShardManifest | null> {
    if (!manifestPromise) {
      manifestPromise = fetchManifest().then((parsed) => {
        loadedUrls.clear();
        settledManifest = parsed;
        manifestAnswered = true;
        if (!parsed) manifestPromise = null;
        return parsed;
      });
    }
    return manifestPromise;
  }

  function loadWholeIndexResult(): Promise<SlimShardLoadResult> {
    const wholeIndexPath = shardRequestPath(slimVenuesPath);
    const wholeIndexOptions =
      EXPECTED_MAP_DATA_REVISION === undefined
        ? options
        : {
            ...options,
            expectedRevision: EXPECTED_MAP_DATA_REVISION,
            acceptRevisionSkew: true,
          };
    return loadSlimVenuesFromPathResult(wholeIndexPath, wholeIndexOptions).then((result) => {
      if (result.status === "ready") wholeIndexLoaded = true;
      return result;
    });
  }

  function loadWholeIndex(): Promise<SlimVenue[]> {
    return loadWholeIndexResult().then((result) => result.rows);
  }

  // Fetch one shard body once; a failure (no offline mirror) is NOT memoized as
  // loaded, so a later call retries it. A SPECULATIVE read (the core guessed
  // before the manifest answered) never reports a refusal: the manifest may
  // yet adopt the very revision it was refused for.
  function loadShard(
    url: string,
    speculative = false,
    foreground = false,
  ): Promise<SlimShardLoadResult> {
    const expectedPriceDatasetDigest = settledManifest?.priceDatasetDigest;
    const requestPath = shardRequestPath(url, packRequestRevision);
    const key = shardKey(url);
    let p = shardPromises.get(key);
    if (p && foreground) {
      const queuedIndex = queuedShardReads.findIndex((read) => read.key === key);
      if (queuedIndex !== -1) {
        const queued = queuedShardReads.splice(queuedIndex, 1)[0];
        if (queued) queuedForegroundShardReads.push(queued);
      }
    }
    if (!p) {
      // A snapshot read is shared through spatialReads alone. It still takes
      // the early warm, which it checks against the snapshot, unless a Retry
      // built this loader.
      const snapshotReadOptions = expectedPriceDatasetDigest
        ? { expectedPriceDatasetDigest, bypassInFlight: true, bypassEarlyWarm: options.bypassInFlight === true }
        : {};
      const expectedRevision = packRevision;
      const shardOptions =
        expectedRevision === undefined
          ? { ...options, ...snapshotReadOptions }
          : {
              ...options,
              expectedRevision,
              ...snapshotReadOptions,
              onRevisionSkew: (served: unknown) => shardSkews.set(requestPath, { served }),
            };
      shardSkews.delete(requestPath);
      let shared = spatialReads.get(fetch);
      if (!shared) { shared = new Map(); spatialReads.set(fetch, shared); }
      const joinable = (entry: SharedSpatialRead | undefined) =>
        entry && sharedAfterRetry(entry) ? entry : undefined;
      let read = expectedPriceDatasetDigest ? joinable(shared.get(key))?.result : undefined;
      if (!read) {
        const slot: ShardSlot = {};
        const fresh = () => readShardWithSlot(requestPath, shardOptions, foreground, key, slot)
          .catch(() => ({ rows: [], status: "unavailable" as const }));
        // The core guessed before the manifest named its price snapshot is the
        // same file. Its answer stands for that snapshot when it carries it.
        const guessed = expectedPriceDatasetDigest ? joinable(shared.get(requestPath)) : undefined;
        const reusing = { current: guessed };
        read = guessed
          ? guessed.result.then((result) => {
            if (result.status === "ready" && result.priceDatasetDigest === expectedPriceDatasetDigest) return result;
            reusing.current = undefined;
            return fresh();
          })
          : fresh();
        if (expectedPriceDatasetDigest || speculative) {
          const entry: SharedSpatialRead = { result: read, slot, queuedBehind: activeShardReads, reusing, ready: false };
          shared.set(key, entry);
          void read.then((result) => {
            if (result.status === "ready") entry.ready = true;
            else if (shared.get(key) === entry) shared.delete(key);
          });
        }
      }
      const created = read.then((result) => {
        if (result.status !== "ready") shardPromises.delete(key);
        return result;
      });
      shardPromises.set(key, created);
      p = created;
    }
    return p.then((result) => {
      if (
        requestPath !== shardRequestPath(url, packRequestRevision) ||
        expectedPriceDatasetDigest !== settledManifest?.priceDatasetDigest
      ) return loadShard(url, speculative, foreground);
      if (result.status === "ready" && manifestAnswered) loadedUrls.add(url);
      if (speculative) return result;
      const skew = shardSkews.get(requestPath);
      if (result.status === "unavailable" && skew) {
        shardSkews.delete(requestPath);
        reportMapDataRevisionSkew({
          asset: "shard",
          outcome: "refused",
          expected: packRevision,
          served: skew.served,
        });
      }
      return result;
    });
  }

  function coreEntry(m: ShardManifest): ShardEntry | undefined {
    return m.shards.find((s) => s.core);
  }

  async function initialResult(bounds: MapBounds): Promise<SlimShardLoadResult> {
    // Keep first visit on the compatibility path. The spatial manifest and
    // cell requests are useful after pins appear, but they must not tax the
    // first pin-ready measurement.
    const deferLondonCells = options.deferSpatial && manifestPath === "/data/venues_slim.manifest.json";
    if (deferLondonCells) {
      const guessedUrl = guessedCoreShardUrl(slimVenuesPath);
      const guessed = await loadShard(guessedUrl, true);
      // A guess refused for its REVISION falls through to the manifest, which
      // can adopt the revision the server holds; a map with no pins is never
      // the answer. Any other failure keeps its old meaning.
      if (!shardSkews.has(shardRequestPath(guessedUrl, packRequestRevision))) {
        deliverRows([{ url: guessedUrl }], [guessed]);
        return guessed;
      }
    }
    const m = await manifest();
    if (!m) {
      return manifestRevisionRejected
        ? { rows: [], status: "unavailable" }
        : loadWholeIndexResult();
    }
    const openingCore = deferLondonCells ? coreEntry(m) : undefined;
    const openingCoreResult = openingCore ? await loadShard(openingCore.url, false, true) : undefined;
    if (openingCore && openingCoreResult?.status === "ready" && openingCoreResult.rows.length > 0) {
      return { ...openingCoreResult, rows: deliverRows([openingCore], [openingCoreResult]) };
    }
    const needed = shardsForBounds(m, bounds, 0, true).filter(
      (s) => !loadedUrls.has(s.url),
    );
    if (needed.length === 0) return { rows: [], status: "ready" };
    const results = await Promise.all(needed.map((s) =>
      s === openingCore && openingCoreResult ? openingCoreResult : loadShard(s.url),
    ));
    return {
      rows: deliverRows(needed, results),
      status: results.every((result) => result.status === "ready") ? "ready" : "unavailable",
    };
  }

  return {
    async core(): Promise<SlimVenue[]> {
      const guessedCoreUrl = guessedCoreShardUrl(slimVenuesPath);
      // Speculative: started beside the manifest so first paint does not wait
      // for one round trip before starting the next. It is only ever AWAITED
      // once the manifest names that very URL as its core, so a city with no
      // manifest (or a differently named core) is not serialised behind a
      // request its answer discards. loadShard never rejects.
      const guessedRows = loadShard(guessedCoreUrl, true);
      const m = await manifest();
      if (!m) return manifestRevisionRejected ? [] : loadWholeIndex();
      const core = coreEntry(m);
      if (!core) return manifestRevisionRejected ? [] : loadWholeIndex();
      // The guess was asked under the baked revision; once a skewed manifest
      // is adopted its core must carry the manifest's revision instead.
      if (core.url === guessedCoreUrl && packRequestRevision === MAP_DATA_REVISION) {
        await guessedRows;
      }
      return deliverRows([core], [await loadShard(core.url)]);
    },

    async inBounds(bounds: MapBounds, ring = 0): Promise<SlimVenue[]> {
      const m = await manifest();
      if (!m) return [];
      const needed = shardsForBounds(m, bounds, ring, true).filter(
        (s) => !deliveredShardKeys.has(shardKey(s.url)),
      );
      if (needed.length === 0) return [];
      const results = await Promise.all(
        needed.map((s) => loadShard(s.url, false, ring === VIEWPORT_SHARD_RING)),
      );
      return deliverRows(needed, results);
    },

    async initial(bounds: MapBounds): Promise<SlimVenue[]> {
      return (await initialResult(bounds)).rows;
    },

    initialResult,

    async nearPoint(lat: number, lng: number, radiusKm = WALKABLE_RADIUS_KM): Promise<SlimShardLoadResult> {
      const m = await manifest();
      if (!m) {
        return {
          rows: [],
          status: wholeIndexLoaded && !manifestRevisionRejected ? "ready" : "unavailable",
        };
      }
      const needed = shardsForBounds(
        m,
        boundsForRadius(lat, lng, radiusKm),
        0,
        true,
      ).filter((s) => s.partition !== "kind");
      if (needed.length === 0) return { rows: [], status: "ready" };
      let results = await Promise.all(needed.map((s) => loadShard(s.url)));
      const unavailable = needed.filter((s, index) => results[index]?.status === "unavailable");
      if (unavailable.length > 0) {
        const retries = await Promise.all(unavailable.map((s) => loadShard(s.url)));
        const retryByUrl = new Map(unavailable.map((s, index) => [s.url, retries[index]]));
        results = results.map((result, index) => retryByUrl.get(needed[index]?.url ?? "") ?? result);
      }
      return {
        rows: deliverRows(needed, results),
        ...(m.priceDatasetDigest ? { priceDatasetDigest: m.priceDatasetDigest } : {}),
        status: results.every((result) => result.status === "ready")
          ? "ready"
          : "unavailable",
      };
    },

    async all(): Promise<SlimVenue[]> {
      const m = await manifest();
      if (!m) return manifestRevisionRejected ? [] : loadWholeIndex();
      const results = await Promise.all(m.shards.map((s) => loadShard(s.url)));
      return deliverRows(m.shards, results);
    },

    coverageComplete(bounds: MapBounds): boolean | null {
      if (wholeIndexLoaded) return true;
      if (!manifestAnswered) return null;
      if (!settledManifest) return false;
      return boundsCoveredByLoadedShards(settledManifest, loadedUrls, bounds);
    },

    deliveryCount: () => deliveries,

    rowsDelivered(bounds: MapBounds): boolean {
      if (wholeIndexLoaded) return true;
      if (!settledManifest) return false;
      return settledManifest.shards
        .filter((shard) => bboxIntersects(shard.bbox, bounds))
        .every((shard) => deliveredShardKeys.has(shardKey(shard.url)));
    },
  };
}
