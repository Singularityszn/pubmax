import { reviewedBaseClub, restoreClub } from "@/lib/ukBaseClubs";
import { currentUkPubAddress } from "@/lib/ukPubAddress";
import { fairPintDrawPending, waitForFairPintDraw } from "@/lib/mapFirstVisitArrivalGate";
// The UK BASE layer: every `amenity=pub` in the UK, streamed to the map one
// grid cell at a time.
//
// These are not venues in the product sense. OSM supplies no recorded price,
// amenities, curation or detail record. A sampled estimate can accompany a row.
// They deliberately live OUTSIDE the venue index:
// they never enter `venues`, which is what keeps them out of curated search,
// the price filters and the crawl router. Map search may match RESIDENT
// streamed pubs client-side (lib/ukBasePubSearch.ts) and NATIONAL name hits
// via GET /api/map-search (lib/ukNationalPubSearch.server.ts) — the browser
// never downloads the country-wide pack.
// They exist as map features, a separate in-viewport unverified list, and
// price-submission targets.
//
// DELIVERY. scripts/build_uk_base_shards.mjs emits a manifest plus one file per
// ~28 x ~17 km cell under /data/uk_base/. This module fetches:
//   • the manifest once, the first time the camera crosses UK_BASE_MIN_ZOOM;
//   • a cell body only when the (padded) viewport overlaps its bbox.
// London's normal city-centre opening starts at the gate and loads only its
// viewport cells. A wider camera that stays below the gate pays no shard and
// no manifest, only the count overview (lib/ukBaseOverview.ts).
//
// RESIDENCY. Shards are held in a small LRU (MAX_RESIDENT_SHARDS) rather than
// accumulated, so panning the length of the country cannot grow the tab without
// bound. An evicted cell is simply refetched (and the service worker's
// stale-while-revalidate `/data/*.json` rule usually answers it from disk).

import {
  bboxContainsPoint,
  bboxIntersects,
  type MapBounds,
  type ShardEntry,
  type ShardManifest,
  parseShardManifest,
} from "@/lib/slimShards";
import { lngLatOf } from "@/lib/geo";
import { displayVenueName, venueSourceNameField } from "@/lib/venueDisplay";
import { IE_BASE_ID_PREFIX, UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import { spoonsValuePinFor, type SpoonsValuePinLane } from "@/lib/spoonsValue";
import { discardBody } from "@/lib/responseBody";
import { offlineCache } from "@/lib/offlineCache";
import { isVerifiedClosedPub, omitVerifiedClosedPubs } from "@/lib/verifiedClosedPubs";
import { priceStandingFor, priceStandingFigure } from "@/lib/priceTier";
import { priceBandAreaForVenue, priceBandBucket } from "@/lib/priceBand";
import { formatMoneyPence } from "@/lib/formatGbp";
import { basePubPint } from "@/lib/loggedPints";
import { readUkBaseListedPint, type ListedPint } from "@/lib/ukBaseListedPrice.mjs";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { resolveReviewedPin, withoutReviewedDuplicates } from "@/lib/ukBaseReviewedPins";

export const UK_BASE_MANIFEST_PATH = "/data/uk_base/manifest.json";
export const UK_BASE_SHARD_VERSION = 1;
const UK_BASE_URL_PREFIX =
  /^\/data\/uk_base\/(?:packs\/[a-f0-9]{16}\/)?$/;

/**
 * Base ids are salted so they can never collide with a curated `venue-…` id
 * (the convention data/cities/README.md sets for city packs) and so any
 * consumer - the map, the sheet, a submitted price - can tell at a glance that
 * a row is an unverified OSM pub rather than a curated venue.
 */
// The prefix itself is owned by lib/cityVenueIds.ts, the module that answers
// what a venue id says about where it is, and re-exported here so this layer's
// own callers keep their import (review finding F-21).
export { UK_BASE_ID_PREFIX };
/** Maximum stable base ids one store read may cover. */
export const MAX_PROVISIONAL_BASE_VENUE_IDS = 64;
/**
 * Maximum base ids one map visibility request may carry. 256 base ids keep the
 * URL under 8 KB. The price-presence read budgets them in store-sized groups.
 */
export const MAX_BASE_VENUE_IDS_PER_REQUEST = 256;

/**
 * A bar stays a bar. Only reviewed nightclubs can use the club kind.
 * Clubs have menu prices but no comparable pint or estimate.
 */
type UkBaseVenueKind = "pub" | "bar" | "club";

/**
 * What a pub OSM maps with no `name` tag is called on the map. It is a label,
 * not a name: the sheet says the name is not known yet, and nothing that lists
 * or searches pubs by name may ever read it as one.
 */
export const UNNAMED_PUB_LABEL = "Pub";

/** A pub on the base layer. Estimates come from the price bundle, never OSM. */
export type UkBasePub = {
  /** `venue-uk-<osm ref>`, e.g. `venue-uk-n251829660`. Stable across refreshes. */
  id: string;
  /** The current display name, or UNNAMED_PUB_LABEL when `unnamed` is set. */
  name: string;
  /** The mapped name when different, retained for search and identity joins. */
  sourceName?: string;
  /**
   * Set only when OSM states a pub with no name. Absent on every named pub, so
   * a named pub's record and its map feature are byte-for-byte what they were.
   */
  unnamed?: true;
  /** Mapped address, a reviewed operator address or an empty string. */
  address: string;
  lat: number;
  lng: number;
  curatedVenueId: string;
  kind: UkBaseVenueKind;
  /** Present only on a Republic of Ireland base pub; UK rows stay GBP by default. */
  currency?: "EUR";
  listedPint?: ListedPint;
  /** The pint that drinkers logged, in pence, and its day. Set only where it is the pub's price (lib/loggedPints.ts). */
  loggedPint?: readonly [pence: number, day: string];
  estimate?: { priceGbp: number; basis: "nearby" | "locality" | "postcode_area" | "nearest_region" | "uk_median" | "regional_baseline" | "chain_menu"; sampleSize: number; detail: string | number; computedAt: string };
  mapEstimateLabel?: string;
};

// Keep the mapped name searchable. Stop overriding it when OSM changes the
// name or assigns the same spelling to a different object.
const reviewedNames = new Map<string, readonly [string, string]>([
  ["w286088040", ["The Wildfowler", "The Queen Elizabeth"]], // 32 Gayton Road, FHRS 1839745
  ["n603263788", ["Two Brewers", "Dark Horse"]], // 221 Gloucester Road, FHRS 2018010
  ["n583285623", ["Number 15", "Fifteens of St Annes"]], // 42 St Annes Road West, FHRS 109694
  ["n3098361757", ["The Old Falcon", "The Butchers Dog"]], // 57 Market Place, FHRS 1254890
  ["n429269516", ["The Pike & Heron", "New Inn"]], // Market Place, Hornsea, Historic England 1249384
  ["w156734417", ["The Craft Beer Co", "The Catherine Eddowes"]], // 29-31 Mitre Street, London CAMRA update 292133
]);

export function currentUkPubName(osmRef: string, mappedName: string): string {
  const match = reviewedNames.get(osmRef);
  return match && match[0] === mappedName ? match[1] : mappedName;
}

export function ukBaseIdFor(osmRef: string, country: "uk" | "ie" = "uk"): string {
  return `${country === "ie" ? IE_BASE_ID_PREFIX : UK_BASE_ID_PREFIX}${osmRef}`;
}

export function isUkBaseId(id: string): boolean {
  return id.startsWith(UK_BASE_ID_PREFIX) || id.startsWith(IE_BASE_ID_PREFIX);
}

export function isIrelandBaseId(id: string): boolean {
  return id.startsWith(IE_BASE_ID_PREFIX);
}


/**
 * One shard row is a tuple, not an object: the bodies are machine-generated and
 * the map fetches them while the user pans, so repeating six keys across the
 * country-wide pack is paid for in the one place that matters.
 * `[osmRef, name, address, lat, lng, curatedVenueId]`, followed by "bar"
 * or "club" on those pins. The optional "ie" flag is for pubs and bars.
 */
type ShardRow = [string, string, string, number, number, string, ...string[]];

type UkBaseManifest = ShardManifest & { estimateComputedAt?: string };

export function parseUkBaseEstimate(value: unknown): UkBasePub["estimate"] {
  if (!value || typeof value !== "object") return undefined;
  const { priceGbp, basis, sampleSize, detail, computedAt } = value as Record<string, unknown>;
  if (typeof priceGbp !== "number" || !Number.isFinite(priceGbp) || priceGbp < 2 || priceGbp > 12 ||
    typeof sampleSize !== "number" || !Number.isInteger(sampleSize) || sampleSize < 3 ||
    typeof computedAt !== "string" || !Number.isFinite(Date.parse(computedAt)) ||
    !((basis === "nearby" && (detail === 0.8 || detail === 2)) ||
      ((basis === "locality" || basis === "postcode_area" || basis === "nearest_region" || basis === "uk_median" || basis === "regional_baseline" || basis === "chain_menu") && typeof detail === "string" && detail.trim().length > 0))) return undefined;
  return { priceGbp, basis, sampleSize, detail, computedAt };
}

function isShardRow(value: unknown): value is ShardRow {
  if (!Array.isArray(value) || value.length < 6 || value.length > 8) return false;
  const flags = value.slice(6);
  if (typeof value[0] !== "string") return false;
  const club = reviewedBaseClub(ukBaseIdFor(value[0]));
  if (club || flags.includes("club")) {
    return !!club && flags.length === 1 && flags[0] === "club" &&
      value[1] === club.name && value[2] === club.address && value[5] === "" &&
      value[3] === Number(club.lat.toFixed(5)) && value[4] === Number(club.lng.toFixed(5));
  }
  if (!flags.every((flag) => flag === "bar" || flag === "ie") || new Set(flags).size !== flags.length) return false;
  return (
    value[0].length > 0 &&
    // "" is an unnamed pub (see parseUkBaseShard); a bar always has its name.
    typeof value[1] === "string" &&
    (value[1].length > 0 || !flags.includes("bar")) &&
    typeof value[2] === "string" &&
    typeof value[3] === "number" &&
    Number.isFinite(value[3]) &&
    typeof value[4] === "number" &&
    Number.isFinite(value[4]) &&
    typeof value[5] === "string"
  );
}

/**
 * Parse a shard body into pubs, dropping malformed rows rather than letting a
 * drifted refresh poison the map (same defensiveness as lib/venuesSlim.ts).
 */
export function parseUkBaseShard(
  value: unknown,
  manifestEstimateComputedAt?: string,
): UkBasePub[] {
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const rows = record.pubs;
  const listedPints = record.listedPints;
  const computedAt = record.estimateComputedAt ?? manifestEstimateComputedAt;
  const estimates = record.estimates;
  const bases = record.estimateBases;
  if (!Array.isArray(rows)) return [];
  const pubs: UkBasePub[] = [];
  for (const [index, row] of rows.entries()) {
    if (!isShardRow(row)) continue;
    const club = row[6] === "club";
    const listedPint = !club && listedPints && typeof listedPints === "object"
      ? readUkBaseListedPint((listedPints as Record<string, unknown>)[row[0]], record.listedDays) : null;
    const unnamed = row[1].length === 0;
    const name = unnamed ? UNNAMED_PUB_LABEL : displayVenueName(currentUkPubName(row[0], row[1]));
    const encoded = !club && Array.isArray(estimates) && estimates.length === rows.length ? estimates[index] : undefined;
    const estimate = Array.isArray(encoded) && (encoded.length === 4 || encoded.length === 5) &&
      Number.isInteger(encoded[0]) && Number.isInteger(encoded[1]) && Array.isArray(bases) &&
      typeof computedAt === "string" && Number.isFinite(Date.parse(computedAt))
      ? parseUkBaseEstimate({ priceGbp: encoded[0] / 100, basis: bases[encoded[1]], sampleSize: encoded[2], detail: encoded[3], computedAt: encoded.length === 5 ? encoded[4] : computedAt })
      : undefined;
    const flags = row.slice(6);
    const country = flags.includes("ie") ? "ie" as const : "uk" as const;
    pubs.push({
      id: ukBaseIdFor(row[0], country),
      name,
      ...(unnamed ? { unnamed: true as const } : venueSourceNameField(row[1], name)),
      address: currentUkPubAddress(row[0], row[2], row[1]),
      lat: row[3],
      lng: row[4],
      curatedVenueId: row[5],
      kind: club ? "club" : flags.includes("bar") ? "bar" : "pub",
      ...(country === "ie" ? { currency: "EUR" as const } : {}),
      ...(estimate ? { estimate } : {}),
      ...(listedPint ? { listedPint } : {}),
    });
  }
  return pubs;
}

export function parseUkBaseShardForEntry(
  value: unknown,
  entry: ShardEntry,
  manifestEstimateComputedAt?: string,
): UkBasePub[] | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== UK_BASE_SHARD_VERSION ||
    record.cell !== entry.id ||
    !Array.isArray(record.pubs) ||
    record.pubs.length !== entry.count
  ) {
    return null;
  }
  const pubs = parseUkBaseShard(value, manifestEstimateComputedAt);
  return pubs.length === entry.count ? pubs : null;
}

export function parseUkBaseManifest(value: unknown): UkBaseManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const manifest = value as Record<string, unknown>;
  if (
    typeof manifest.urlPrefix !== "string" ||
    !UK_BASE_URL_PREFIX.test(manifest.urlPrefix) ||
    !Array.isArray(manifest.shards)
  ) {
    return null;
  }
  const shards: Record<string, unknown>[] = [];
  for (const raw of manifest.shards) {
    if (typeof raw !== "object" || raw === null || "url" in raw) return null;
    const shard = raw as Record<string, unknown>;
    if (
      typeof shard.id !== "string" ||
      !shard.id ||
      shard.id.includes("/") ||
      shard.id.includes("\\") ||
      shard.id.includes("..")
    ) {
      return null;
    }
    shards.push({
      ...shard,
      core: shard.core === undefined ? false : shard.core,
      url: `${manifest.urlPrefix}${shard.id}.json`,
    });
  }
  if (
    manifest.estimateComputedAt !== undefined &&
    (typeof manifest.estimateComputedAt !== "string" ||
      !Number.isFinite(Date.parse(manifest.estimateComputedAt)))
  ) {
    return null;
  }
  const parsed = parseShardManifest({ ...manifest, shards });
  return parsed
    ? {
        ...parsed,
        ...(typeof manifest.estimateComputedAt === "string"
          ? { estimateComputedAt: manifest.estimateComputedAt }
          : {}),
      }
    : null;
}

/**
 * How many cell bodies stay resident. Twelve covers a wide desktop viewport
 * (~3-4 cells at the zoom gate), ordinary pad neighbours, and a short long-pan
 * trail so a reverse swipe does not blank, without holding the country-wide
 * pack (605 cells). Cap stays ≤12 so residency cannot quietly become "download
 * the UK"; the prune path still refuses to drop a cell the current draw set
 * needs.
 */
const MAX_RESIDENT_SHARDS = 12;

/**
 * Viewport padding, as a fraction of the viewport's own span, applied before
 * choosing cells. Pubs just off-screen are fetched before they are panned to,
 * so a slow pan reveals pins rather than a blank strip that fills in late.
 */
const BOUNDS_PAD_RATIO = 0.35;

/**
 * Extra pad applied only on the leading edges of a detected pan, as a fraction
 * of the viewport span. Ordinary BOUNDS_PAD_RATIO covers a slow nudge; this
 * covers a sustained swipe so the next cell is already in flight before the
 * camera settles on it. Kept below one full viewport so a long pan still pays
 * per settle rather than prefetching a corridor down the country.
 */
export const PAN_AHEAD_PAD_RATIO = 0.5;

/**
 * Max neighbour shards warmed beyond the drawn (padded) viewport on one settle.
 * Prefetch only fills residency; it does not widen the GeoJSON source, so pin
 * count and payload stay honest to what the camera covers.
 */
const MAX_PAN_PREFETCH_SHARDS = 2;

/** Centre drift below this (degrees) is treated as zoom-only, not a pan. */
const PAN_EPSILON_DEG = 1e-5;

export type PanDelta = { dLng: number; dLat: number };

export function padBounds(bounds: MapBounds, ratio = BOUNDS_PAD_RATIO): MapBounds {
  const lonPad = Math.abs(bounds.east - bounds.west) * ratio;
  const latPad = Math.abs(bounds.north - bounds.south) * ratio;
  return {
    west: bounds.west - lonPad,
    east: bounds.east + lonPad,
    south: bounds.south - latPad,
    north: bounds.north + latPad,
  };
}

function boundsCenter(bounds: MapBounds): { lat: number; lng: number } {
  return {
    lat: (bounds.south + bounds.north) / 2,
    lng: (bounds.west + bounds.east) / 2,
  };
}

/**
 * Camera centre delta between two settles. Null when there is no previous
 * settle or the centre barely moved (a zoom-only settle must not stretch pad
 * along a ghost pan).
 */
export function panDeltaBetween(
  previous: MapBounds | null,
  next: MapBounds,
): PanDelta | null {
  if (!previous) return null;
  const from = boundsCenter(previous);
  const to = boundsCenter(next);
  const dLng = to.lng - from.lng;
  const dLat = to.lat - from.lat;
  if (Math.abs(dLng) < PAN_EPSILON_DEG && Math.abs(dLat) < PAN_EPSILON_DEG) {
    return null;
  }
  return { dLng, dLat };
}

/**
 * Ordinary viewport pad, then stretch the leading edges when the camera is
 * mid-pan so the next cell intersects the prefetch window before it enters the
 * draw pad.
 */
export function padBoundsForPan(
  bounds: MapBounds,
  pan: PanDelta | null,
): MapBounds {
  const padded = padBounds(bounds, BOUNDS_PAD_RATIO);
  if (!pan) return padded;
  const lonSpan = Math.abs(bounds.east - bounds.west);
  const latSpan = Math.abs(bounds.north - bounds.south);
  const aheadLon = lonSpan * PAN_AHEAD_PAD_RATIO;
  const aheadLat = latSpan * PAN_AHEAD_PAD_RATIO;
  return {
    west: padded.west - (pan.dLng < 0 ? aheadLon : 0),
    east: padded.east + (pan.dLng > 0 ? aheadLon : 0),
    south: padded.south - (pan.dLat < 0 ? aheadLat : 0),
    north: padded.north + (pan.dLat > 0 ? aheadLat : 0),
  };
}

/**
 * Pick up to `budget` shards that sit in the pan-ahead pad but are not already
 * in the draw set. Pure: no fetch. Used to warm residency without widening the
 * drawn source to the trail behind the camera.
 */
function selectPanPrefetchShards(
  shards: readonly ShardEntry[],
  drawnUrls: ReadonlySet<string>,
  panPad: MapBounds,
  budget = MAX_PAN_PREFETCH_SHARDS,
): ShardEntry[] {
  if (budget <= 0) return [];
  const out: ShardEntry[] = [];
  for (const shard of shards) {
    if (drawnUrls.has(shard.url)) continue;
    if (!bboxIntersects(shard.bbox, panPad)) continue;
    out.push(shard);
    if (out.length >= budget) break;
  }
  return out;
}

export type UkBaseLoader = {
  /**
   * Every base pub from the cells covering `bounds`, fetching the ones that are
   * not resident. Returns the WHOLE viewport's set (not just the new cells), so
   * a caller can hand the result straight to a map source. Never throws. A read
   * that cannot load every drawn cell is unavailable, never ready-empty, and
   * failed cells are retried on the next call.
   * On a sustained pan, neighbour cells along the pan direction are warmed into
   * residency (up to MAX_PAN_PREFETCH_SHARDS) but not returned here.
   */
  pubsForBounds(bounds: MapBounds): Promise<UkBaseViewportRead>;
  /** A resident pub by id, for the sheet a tap opens. Null when not resident. */
  find(id: string): UkBasePub | null;
  /**
   * Resolve a `venue-uk-*` id without waiting for the current viewport stream.
   * Uses residency first; with a location hint, fetches the one cell that
   * contains the point. Without a hint (or when the hint's cell does not carry
   * the id), returns null so the caller can fail closed or ask the server.
   */
  restorePub(
    id: string,
    hint?: { lat: number; lng: number } | null,
  ): Promise<UkBasePub | null>;
};

type UkBaseViewportRead = {
  status: "ready" | "unavailable";
  pubs: UkBasePub[];
};

export type UkBaseStreamStatus =
  | "zoom_required"
  | "loading"
  | "ready"
  | "unavailable"
  | "suspended";

type UkBaseShardRead = UkBaseViewportRead;

const MANIFEST_OFFLINE_KEY = "uk_base_manifest:v1";

/**
 * Build the loader. One per map instance; state (manifest promise + resident
 * shards) is private to it.
 *
 * Offline: the MANIFEST is mirrored to IndexedDB because without it no cell can
 * be addressed at all. Cell bodies are not mirrored. public/sw.js already
 * serves `/data/*.json` stale-while-revalidate, so an IndexedDB copy of the
 * shard pack would duplicate that cache and consume additional quota.
 */
export function createUkBaseLoader(options?: {
  /** Test seam. Production reads the committed closed-pub refs. */
  closedOsmRefs?: ReadonlySet<string>;
}): UkBaseLoader {
  let manifestPromise: Promise<UkBaseManifest | null> | null = null;
  // Insertion-ordered LRU: re-reading a shard moves it to the back.
  const resident = new Map<string, UkBasePub[]>();
  // In-flight fetches, so a burst of moveends cannot stack duplicate requests.
  const inFlight = new Map<string, Promise<UkBaseShardRead>>();
  // Previous settle, for pan-direction prefetch. Null until the first call.
  let lastBounds: MapBounds | null = null;

  async function fetchManifest(): Promise<UkBaseManifest | null> {
    try {
      if (fairPintDrawPending()) await waitForFairPintDraw();
      const requestPath = MAP_DATA_REVISION === "local"
        ? UK_BASE_MANIFEST_PATH
        : `${UK_BASE_MANIFEST_PATH}?v=${encodeURIComponent(MAP_DATA_REVISION)}`;
      const response = await fetch(requestPath, { priority: "low" });
      if (!response.ok) {
        discardBody(response);
        throw new Error(`HTTP ${response.status}`);
      }
      const payload: unknown = await response.json();
      const parsed = parseUkBaseManifest(payload);
      if (parsed) void offlineCache.set(MANIFEST_OFFLINE_KEY, payload);
      return parsed;
    } catch {
      return parseUkBaseManifest(
        await offlineCache.get<unknown>(MANIFEST_OFFLINE_KEY),
      );
    }
  }

  function manifest(): Promise<UkBaseManifest | null> {
    if (!manifestPromise) {
      // A null resolution (offline first crossing, no IndexedDB mirror yet) is
      // NOT memoized: the next call refetches, matching how shard-body
      // failures already retry, so a transient failure never kills the layer
      // for the whole map session.
      manifestPromise = fetchManifest().then((parsed) => {
        if (!parsed) manifestPromise = null;
        return parsed;
      });
    }
    return manifestPromise;
  }

  function touch(url: string, pubs: UkBasePub[]): void {
    resident.delete(url);
    resident.set(url, pubs);
  }

  /**
   * Evict least-recently-used cells back to the cap, but never one the current
   * viewport still needs - a wide desktop camera can straddle more cells than
   * the cap, and dropping one it is painting would thrash it straight back.
   */
  function prune(keep: Set<string>): void {
    for (const url of [...resident.keys()]) {
      if (resident.size <= MAX_RESIDENT_SHARDS) break;
      if (keep.has(url)) continue;
      resident.delete(url);
    }
  }

  function loadShard(
    entry: ShardEntry,
    estimateComputedAt?: string,
  ): Promise<UkBaseShardRead> {
    const cached = resident.get(entry.url);
    if (cached) {
      touch(entry.url, cached);
      return Promise.resolve({ status: "ready", pubs: cached });
    }
    const pending = inFlight.get(entry.url);
    if (pending) return pending;
    const request = (async () => {
      if (fairPintDrawPending()) await waitForFairPintDraw();
      return fetch(entry.url, { priority: "low" });
    })()
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const pubs = parseUkBaseShardForEntry(
          await response.json(),
          entry,
          estimateComputedAt,
        );
        if (!pubs) throw new Error("Invalid UK base shard");
        touch(entry.url, pubs);
        return { status: "ready" as const, pubs };
      })
      .catch(() => ({ status: "unavailable" as const, pubs: [] }))
      .finally(() => {
        inFlight.delete(entry.url);
      });
    inFlight.set(entry.url, request);
    return request;
  }

  function findResident(id: string): UkBasePub | null {
    if (!isUkBaseId(id) || isVerifiedClosedPub(id, options?.closedOsmRefs)) return null;
    for (const pubs of resident.values()) {
      const hit = pubs.find((pub) => pub.id === id);
      if (hit) return resolveReviewedPin(hit, pubs, options?.closedOsmRefs);
    }
    return null;
  }

  return {
    async pubsForBounds(bounds: MapBounds): Promise<UkBaseViewportRead> {
      const loaded = await manifest();
      if (!loaded) return { status: "unavailable", pubs: [] };
      const pan = panDeltaBetween(lastBounds, bounds);
      lastBounds = bounds;
      const drawPad = padBounds(bounds);
      const drawEntries = loaded.shards.filter((shard) =>
        bboxIntersects(shard.bbox, drawPad),
      );
      if (drawEntries.length === 0) return { status: "ready", pubs: [] };
      const drawUrls = new Set(drawEntries.map((entry) => entry.url));
      const prefetchEntries = selectPanPrefetchShards(
        loaded.shards,
        drawUrls,
        padBoundsForPan(bounds, pan),
      );
      const results = await Promise.all([
        ...drawEntries.map((entry) => loadShard(entry, loaded.estimateComputedAt)),
        ...prefetchEntries.map((entry) => loadShard(entry, loaded.estimateComputedAt)),
      ]);
      prune(
        new Set([
          ...drawUrls,
          ...prefetchEntries.map((entry) => entry.url),
        ]),
      );
      const drawn = results.slice(0, drawEntries.length);
      return {
        status: drawn.some((result) => result.status === "unavailable")
          ? "unavailable"
          : "ready",
        pubs: omitVerifiedClosedPubs(drawn.flatMap((result) => withoutReviewedDuplicates(result.pubs)), options?.closedOsmRefs),
      };
    },

    find(id: string): UkBasePub | null {
      return findResident(id);
    },

    async restorePub(
      id: string,
      hint: { lat: number; lng: number } | null = null,
    ): Promise<UkBasePub | null> {
      if (!isUkBaseId(id)) return null;
      const residentHit = findResident(id);
      if (residentHit) return residentHit;
      if (
        !hint ||
        !Number.isFinite(hint.lat) ||
        !Number.isFinite(hint.lng) ||
        Math.abs(hint.lat) > 90 ||
        Math.abs(hint.lng) > 180
      ) {
        return null;
      }
      const loaded = await manifest();
      if (!loaded) return null;
      const entry = loaded.shards.find((shard) =>
        bboxContainsPoint(shard.bbox, hint.lat, hint.lng),
      );
      if (!entry) return null;
      await loadShard(entry, loaded.estimateComputedAt);
      prune(new Set([entry.url]));
      return findResident(id);
    },
  };
}

function ukBaseEstimateLabel(
  pub: UkBasePub,
  spoonsValue: SpoonsValuePinLane | null,
  presence: ReadonlyMap<string, PublicPricePresence> | null,
): string | null {
  return pub.kind !== "club" && pub.estimate && !basePubPint(pub) && !spoonsValue && presence?.get(pub.id) === "absent"
    ? priceStandingFigure(priceStandingFor({ estimate: pub.estimate })) : null;
}

export function ukBasePubsWithEstimateLabels(
  pubs: UkBasePub[],
  spoonsValue: SpoonsValuePinLane | null,
  presence: ReadonlyMap<string, PublicPricePresence>,
): UkBasePub[] {
  return pubs.map((pub) => {
    const label = ukBaseEstimateLabel(pub, spoonsValue, presence);
    return label || pub.mapEstimateLabel ? { ...pub, mapEstimateLabel: label ?? undefined } : pub;
  });
}

/**
 * Base pubs → GeoJSON for the `uk-base` source. Estimates can label a point
 * after public-price absence is known. They never supply a price bucket,
 * so the price-colour system cannot treat them as recorded prices.
 *
 * The whole record rides in the feature so a tap can open the sheet straight
 * from what MapLibre hands back, with no second lookup.
 */
export function ukBasePubsToGeoJSON(
  pubs: UkBasePub[],
  provisionalVenueIds: ReadonlySet<string> | null = null,
  // A non-null lane means the Spoons value lens owns the map. Most Wetherspoon
  // pubs in the country are base pins rather than curated venues (676 of the
  // 788 the ranking joins), so the lens would be nearly empty without this.
  // The two stamped properties are ADDITIVE and absent on every other pub, so
  // a pin outside the ranking is untouched and nothing here can reach a price
  // surface: `spoonsBucket` is a value band, never a price bucket.
  spoonsValue: SpoonsValuePinLane | null = null,
  presence: ReadonlyMap<string, PublicPricePresence> | null = null,
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: pubs.map((pub) => {
      const club = pub.kind === "club";
      const spoons = !club && spoonsValue ? spoonsValuePinFor(spoonsValue, pub.id) : null;
      const estimate = club ? undefined : pub.estimate;
      const listed = spoonsValue ? null : basePubPint(pub);
      const estimateLabel = ukBaseEstimateLabel(pub, spoonsValue, presence);
      return {
        type: "Feature" as const,
        properties: {
          id: pub.id,
          name: pub.name,
          address: pub.address,
          curatedVenueId: pub.curatedVenueId,
          // A logged pint that is the price needs no mark for a report that waits.
          provisional: !club && !pub.loggedPint && Boolean(provisionalVenueIds?.has(pub.id)),
          // Pub features predate the kind field.
          ...(pub.kind !== "pub" ? { kind: pub.kind } : {}),
          // Additive for the same reason: only a pub with no name carries it,
          // and the layers read it to hold that pin back to street zoom.
          ...(pub.unnamed ? { unnamed: true } : {}),
          ...(estimate ? { estimatePrice: estimate.priceGbp, estimateBasis: estimate.basis, estimateSample: estimate.sampleSize, estimateDetail: estimate.detail, estimateComputedAt: estimate.computedAt } : {}),
          ...(estimateLabel ? { estimateLabel } : {}),
          ...(listed ? {
            listedPriceLabel: formatMoneyPence(listed[0], pub.currency ?? "GBP"),
            // A euro figure never feeds a pound band, a pound limit or the £20 count.
            ...(pub.currency === "EUR"
              ? { listedPriceEur: listed[0] / 100 }
              : { listedPriceGbp: listed[0] / 100, listedPriceBucket: priceBandBucket(listed[0] / 100, priceBandAreaForVenue(pub.id, pub)) }),
          } : {}),
          ...(spoons && spoons.label
            ? { spoonsBucket: spoons.bucket, spoonsLabel: spoons.label }
            : {}),
        },
        geometry: { type: "Point" as const, coordinates: [pub.lng, pub.lat] },
      };
    }),
  };
}

export function ukBasePubsForDrawableVenues(
  pubs: UkBasePub[],
  drawableVenueIds: ReadonlySet<string>,
  maxPrice: number | null = null,
  showListedPints = true,
): UkBasePub[] {
  const maxPence = maxPrice === null ? null : Math.round(maxPrice * 100);
  const drawable = pubs.filter((pub) => {
    if (pub.curatedVenueId && drawableVenueIds.has(pub.curatedVenueId)) return false;
    if (!showListedPints || maxPence === null) return true;
    if (pub.kind === "club") return false;
    const pint = basePubPint(pub);
    if (!pint) return true;
    // A pound limit has no honest answer for a euro price: the pub sits it out.
    return pub.currency !== "EUR" && pint[0] <= maxPence;
  });
  return showListedPints ? drawable : drawable.map((pub) => basePubPint(pub) ? { ...pub, listedPint: undefined, loggedPint: undefined } : pub);
}

/** Recover a base pub from a rendered `uk-base-point` feature. Null if it isn't one. */
export function ukBasePubFromFeature(feature: {
  properties?: GeoJSON.GeoJsonProperties;
  geometry?: GeoJSON.Geometry;
}): UkBasePub | null {
  const props = feature.properties;
  const geometry = feature.geometry;
  if (!props || geometry?.type !== "Point") return null;
  const { id, name, address, curatedVenueId, kind, unnamed } = props;
  if (typeof id !== "string" || !isUkBaseId(id)) return null;
  if (typeof name !== "string" || name.length === 0) return null;
  const lngLat = lngLatOf(geometry.coordinates);
  if (!lngLat || !lngLat.every(Number.isFinite)) return null;
  const [lng, lat] = lngLat;
  if (kind === "club" || reviewedBaseClub(id)) return restoreClub(props);
  const estimate = parseUkBaseEstimate({ priceGbp: props.estimatePrice, basis: props.estimateBasis, sampleSize: props.estimateSample, detail: props.estimateDetail, computedAt: props.estimateComputedAt });
  return {
    id,
    name,
    ...(unnamed === true ? { unnamed: true as const } : {}),
    address: typeof address === "string" ? address : "",
    lat,
    lng,
    curatedVenueId: typeof curatedVenueId === "string" ? curatedVenueId : "",
    kind: kind === "bar" ? "bar" : "pub",
    ...(isIrelandBaseId(id) ? { currency: "EUR" as const } : {}),
    ...(estimate ? { estimate } : {}),
  };
}
