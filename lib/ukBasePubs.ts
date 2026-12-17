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
import { UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import { spoonsValuePinFor, type SpoonsValuePinLane } from "@/lib/spoonsValue";
import { discardBody } from "@/lib/responseBody";
import { offlineCache } from "@/lib/offlineCache";
import { isVerifiedClosedPub, omitVerifiedClosedPubs } from "@/lib/verifiedClosedPubs";
import { priceStandingFor, priceStandingFigure } from "@/lib/priceTier";
import { priceBandAreaForVenue, priceBandBucket } from "@/lib/priceBand";
import { formatPence } from "@/lib/formatGbp";
import { isUkBaseListedPint } from "@/lib/ukBaseListedPrice.mjs";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";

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
/** Maximum stable base ids one viewport visibility read may carry. */
export const MAX_PROVISIONAL_BASE_VENUE_IDS = 64;

/**
 * What OSM states this place is. `amenity=pub` and `amenity=bar` are two
 * different statements and the product may not blur them: a bar called a pub
 * is a lie a reader can check. Both kinds use neutral pins. Their kind does
 * not establish a recorded price or an estimate.
 */
type UkBaseVenueKind = "pub" | "bar";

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
  listedPint?: [pence: number, observedAt: string];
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
]);

export function currentUkPubName(osmRef: string, mappedName: string): string {
  const match = reviewedNames.get(osmRef);
  return match && match[0] === mappedName ? match[1] : mappedName;
}

// Operators' own address pages, checked 17 December 2026. Only fill a blank
// while the map still gives the same name to the same OSM object.
const reviewedAddresses = new Map<string, readonly [string, string]>([
  ["n10173740174", ["The Crown", "East Street, Turners Hill, RH10 4PT"]], // thecrownturnershill.co.uk
  ["n1305559336", ["The Crown", "2 The Square, Aldbourne, SN8 2DU"]], // thecrownaldbourne.co.uk
  ["n13084277944", ["Rose and Crown Pub", "Lea, Wiltshire, SN16 9PA"]], // roseandcrownatlea.co.uk
  ["n13088510760", ["The Rose", "Chelmsford Road, Brentwood, CM15 8RN"]], // theroseshenfield.co.uk
  ["n183077155", ["The Marten Inn", "98 Martin Street, Leicester, LE4 6EU"]], // paddysmarteninn.co.uk
  ["n251065002", ["The Bull", "1 Regent Street, Rolvenden, TN17 4PB"]], // thebullinnrolvenden.co.uk
  ["n309427771", ["The Pheasant", "Audley End, Gestingthorpe, CO9 3AU"]], // thepheasant.net
  ["n335447864", ["The Boot", "48 Park Road, Bracknell, RG12 2LU"]], // bootbracknell.com
  ["n412502285", ["Botany Bay Inn", "A31 Main Road, DT11 9ET"]], // thebotanybaydorset.co.uk
  ["n485656458", ["Bromley Arms", "Main Street, Fiskerton, NG25 0UL"]], // bromleyfiskerton.co.uk
  ["n6174539176", ["The Bull Inn", "High Street, Limpsfield, RH8 0DR"]], // thebullinnlimpsfield.com
  ["n6948346085", ["The Ship", "10 High St, Upavon, SN9 6EA"]], // theshipatupavon.com
  ["n697795138", ["Church House Inn", "Harberton, Totnes, TQ9 7SF"]], // churchhouseinnharberton.com
  ["n982344192", ["Old Market Inn", "Chapel St, Holsworthy, EX22 6AY"]], // oldemarketinn.co.uk
  ["w1017321143", ["The Castle Inn", "High Street, Combe Martin, EX34 0HS"]], // thecastleinncombemartin.co.uk
  ["w1103127227", ["New Inn at Mabe Cornwall", "Church Road, Mabe Burnthouse, TR10 9HN"]], // newinn-penryn.co.uk
  ["w1120554725", ["Oddfellows", "Moor End Road, Mellor, SK6 5PT"]], // oddfellowsmellor.com
  ["w126531318", ["Broom Tavern", "32 High Street, Broom, B50 4HL"]], // broomtavern.co.uk
  ["w141898371", ["The Bear Inn", "16 The Square, Stock, CM4 9LH"]], // thebearstock.com
  ["w169692528", ["The Viper", "Mill Green Rd, Mill Green, CM4 0PT"]], // thevipermillgreen.co.uk
  ["w187646031", ["Church House Inn", "Village Road, Marldon, TQ3 1SL"]], // churchhousemarldon.com
  ["w210683974", ["The Bell", "Main Road, Rettendon, Chelmsford, CM3 8DY"]], // rettendonbell.com
  ["w215499276", ["The Railway", "Station Hill, Curdridge, SO30 2DN"]], // therailwayinnbotley.com
  ["w216238896", ["Bell Inn", "Binton Rd, Welford-on-Avon, CV37 8EB"]], // thebellwelford.co.uk
  ["w220607166", ["The Crown", "14 Church Street, Fordham, CB7 5NJ"]], // crownfordham.pub
  ["w239360758", ["Robin Hood Inn", "Keighley Road, Pecket Well, Hebden Bridge, HX7 8QR"]], // robinhoodinnhebden.co.uk
  ["w309297927", ["The Malt House", "Tamworth Road, Kingsbury, B78 2DL"]], // malthousekingsbury.com
  ["w438784701", ["The Swan Inn", "1 Station Road, Whitacre Heath, B46 2JA"]], // theswanwhitacreheath.co.uk
  ["w439600511", ["The Globe Inn", "Station Rd, Shutta, Looe, PL13 1HN"]], // theglobeinnlooe.co.uk
  ["w59588522", ["Poachers", "Mill Lane, Sindlesham, RG41 5DF"]], // thepoachersgastropub.co.uk
  ["w681367581", ["Dunstan House Inn", "8/10 Love Lane, Burnham on Sea, TA8 1EU"]], // dunstanhouseinn.co.uk
  ["w684438339", ["The Fox", "Loxley, Warwickshire, CV35 9JS"]], // foxloxley.co.uk
  ["w868567289", ["New Inn", "St Owens Cross, Hereford, HR2 8LQ"]], // thenewinnherefordshire.co.uk
  ["w96049472", ["The Anchor Inn", "74 Loughborough Road, Hathern, LE12 5JB"]], // theanchorinnathathern.co.uk
]);

export function currentUkPubAddress(osmRef: string, address: string, mappedName: string): string {
  if (address.trim()) return address;
  // The New Inn operator and company 10769303 confirm this address.
  if (osmRef === "n429269516") return "21 Market Place, Hornsea, HU18 1AN";
  const match = reviewedAddresses.get(osmRef);
  return match && match[0] === mappedName ? match[1] : address;
}

export function ukBaseIdFor(osmRef: string): string {
  return `${UK_BASE_ID_PREFIX}${osmRef}`;
}

export function isUkBaseId(id: string): boolean {
  return id.startsWith(UK_BASE_ID_PREFIX);
}

/**
 * One shard row is a tuple, not an object: the bodies are machine-generated and
 * the map fetches them while the user pans, so repeating six keys across the
 * country-wide pack is paid for in the one place that matters.
 * `[osmRef, name, address, lat, lng, curatedVenueId]`, and `"bar"` as a
 * seventh element where OSM states a bar.
 */
type ShardRow =
  | [string, string, string, number, number, string]
  | [string, string, string, number, number, string, "bar"];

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
  return (
    Array.isArray(value) &&
    (value.length === 6 || (value.length === 7 && value[6] === "bar")) &&
    typeof value[0] === "string" &&
    value[0].length > 0 &&
    // "" is an unnamed pub (see parseUkBaseShard); a bar always has its name.
    typeof value[1] === "string" &&
    (value[1].length > 0 || value[6] !== "bar") &&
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
    const listedPint = listedPints && typeof listedPints === "object"
      ? (listedPints as Record<string, unknown>)[row[0]] : null;
    const unnamed = row[1].length === 0;
    const name = unnamed ? UNNAMED_PUB_LABEL : displayVenueName(currentUkPubName(row[0], row[1]));
    const encoded = Array.isArray(estimates) && estimates.length === rows.length ? estimates[index] : undefined;
    const estimate = Array.isArray(encoded) && (encoded.length === 4 || encoded.length === 5) &&
      Number.isInteger(encoded[0]) && Number.isInteger(encoded[1]) && Array.isArray(bases) &&
      typeof computedAt === "string" && Number.isFinite(Date.parse(computedAt))
      ? parseUkBaseEstimate({ priceGbp: encoded[0] / 100, basis: bases[encoded[1]], sampleSize: encoded[2], detail: encoded[3], computedAt: encoded.length === 5 ? encoded[4] : computedAt })
      : undefined;
    pubs.push({
      id: ukBaseIdFor(row[0]),
      name,
      ...(unnamed ? { unnamed: true as const } : venueSourceNameField(row[1], name)),
      address: currentUkPubAddress(row[0], row[2], row[1]),
      lat: row[3],
      lng: row[4],
      curatedVenueId: row[5],
      kind: row[6] === "bar" ? "bar" : "pub",
      ...(estimate ? { estimate } : {}),
      ...(isUkBaseListedPint(listedPint) ? { listedPint } : {}),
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
export const MAX_RESIDENT_SHARDS = 12;

/**
 * Viewport padding, as a fraction of the viewport's own span, applied before
 * choosing cells. Pubs just off-screen are fetched before they are panned to,
 * so a slow pan reveals pins rather than a blank strip that fills in late.
 */
export const BOUNDS_PAD_RATIO = 0.35;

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
export const MAX_PAN_PREFETCH_SHARDS = 2;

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
  padRatio = BOUNDS_PAD_RATIO,
  panAheadRatio = PAN_AHEAD_PAD_RATIO,
): MapBounds {
  const padded = padBounds(bounds, padRatio);
  if (!pan) return padded;
  const lonSpan = Math.abs(bounds.east - bounds.west);
  const latSpan = Math.abs(bounds.north - bounds.south);
  const aheadLon = lonSpan * panAheadRatio;
  const aheadLat = latSpan * panAheadRatio;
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
export function selectPanPrefetchShards(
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
      if (hit) return hit;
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
        pubs: omitVerifiedClosedPubs(drawn.flatMap((result) => result.pubs), options?.closedOsmRefs),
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
  provisionalVenueIds: ReadonlySet<string> | null,
  spoonsValue: SpoonsValuePinLane | null,
  presence: ReadonlyMap<string, PublicPricePresence> | null,
): string | null {
  return pub.estimate && !pub.listedPint && !spoonsValue && !provisionalVenueIds?.has(pub.id) && presence?.get(pub.id) === "absent"
    ? priceStandingFigure(priceStandingFor({ estimate: pub.estimate })) : null;
}

export function ukBasePubsWithEstimateLabels(
  pubs: UkBasePub[],
  provisionalVenueIds: ReadonlySet<string> | null,
  spoonsValue: SpoonsValuePinLane | null,
  presence: ReadonlyMap<string, PublicPricePresence>,
): UkBasePub[] {
  return pubs.map((pub) => {
    const label = ukBaseEstimateLabel(pub, provisionalVenueIds, spoonsValue, presence);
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
      const spoons = spoonsValue ? spoonsValuePinFor(spoonsValue, pub.id) : null;
      const estimate = pub.estimate;
      const listed = spoonsValue ? null : pub.listedPint;
      const estimateLabel = ukBaseEstimateLabel(pub, provisionalVenueIds, spoonsValue, presence);
      return {
        type: "Feature" as const,
        properties: {
          id: pub.id,
          name: pub.name,
          address: pub.address,
          curatedVenueId: pub.curatedVenueId,
          provisional: Boolean(provisionalVenueIds?.has(pub.id)),
          // Additive, like the Spoons pair below: a pub feature carries no
          // `kind` at all, so the pin layers and every existing reader are
          // untouched by bars joining the source.
          ...(pub.kind === "bar" ? { kind: "bar" } : {}),
          // Additive for the same reason: only a pub with no name carries it,
          // and the layers read it to hold that pin back to street zoom.
          ...(pub.unnamed ? { unnamed: true } : {}),
          ...(estimate ? { estimatePrice: estimate.priceGbp, estimateBasis: estimate.basis, estimateSample: estimate.sampleSize, estimateDetail: estimate.detail, estimateComputedAt: estimate.computedAt } : {}),
          ...(estimateLabel ? { estimateLabel } : {}),
          ...(listed ? {
            listedPriceGbp: listed[0] / 100,
            listedPriceLabel: formatPence(listed[0]),
            listedPriceBucket: priceBandBucket(listed[0] / 100, priceBandAreaForVenue(pub.id)),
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
    return !pub.listedPint || pub.listedPint[0] <= maxPence;
  });
  return showListedPints ? drawable : drawable.map((pub) => pub.listedPint ? { ...pub, listedPint: undefined } : pub);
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
    ...(estimate ? { estimate } : {}),
  };
}
