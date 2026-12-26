"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type * as maplibregl from "maplibre-gl";

import { PIN_MIN_ZOOM as UK_BASE_MIN_ZOOM } from "@/components/map/canvas/pinZoom";
import { writeSourceData } from "@/components/map/canvas/sourceData";
import type { SpoonsValuePinLane } from "@/lib/spoonsValue";
import {
  createUkBaseLoader,
  isIrelandBaseId,
  isUkBaseId,
  parseUkBaseEstimate,
  ukBasePubsWithEstimateLabels,
  ukBasePubsForDrawableVenues,
  ukBasePubsToGeoJSON,
  type UkBaseLoader,
  type UkBasePub,
  type UkBaseStreamStatus,
} from "@/lib/ukBasePubs";
import type { UkBaseKindFilter } from "@/lib/ukBaseKindFilter";
import { basePubPint, basePubsWithLoggedPints } from "@/lib/loggedPints";
import { isUkBaseListedPint } from "@/lib/ukBaseListedPrice.mjs";
import { discardBody } from "@/lib/responseBody";
import { useUkBaseOverview } from "./useUkBaseOverview";
import { useBasePricePresence } from "./useBasePricePresence";
import { useLoggedBasePints } from "./useLoggedBasePints";
import type { VenueSignal } from "@/lib/venueSignal";

// Streams the UK base layer (lib/ukBasePubs.ts) into the map's `uk-base`
// source, one viewport at a time.
//
// Below UK_BASE_MIN_ZOOM this hook fetches no shard and no manifest. The
// count overview (useUkBaseOverview.ts) waits until the first-pin hold ends.
// London's normal Map entry starts at the gate so base pubs are useful at once.
// At or above the gate, only cells covered by the padded camera load.
//
// Zooming back out empties the source rather than leaving thousands of hidden
// features parked in it: the layer's own `minzoom` would stop drawing them, but
// MapLibre would still hold and re-index them on every camera change.
//
// Cold `?sel=venue-uk-*` restore does NOT wait for that viewport stream: it
// resolves the id via a hint-scoped shard fetch (or /api/uk-base/[id]) so a
// shared link can open the sheet before the cell paints.

/** Debounce for camera settle. Short enough to feel immediate after a pan. */
const STREAM_DEBOUNCE_MS = 180;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

type UkBaseRestoreHint = { lat: number; lng: number } | null;

export type UkBaseRestoreFailure = "missing" | "unavailable";

type Options = {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  mapReady: boolean;
  /** Style-load-safe mutation seam owned by PubMapCanvas. */
  applyToMap: (key: string, fn: (map: maplibregl.Map) => void) => void;
  /** Reseeded by buildScene after a theme setStyle wipes every source. */
  ukBaseDataRef: React.MutableRefObject<GeoJSON.FeatureCollection>;
  /** Runs after `ukBaseDataRef` changes, so the key can name the bands it holds. */
  onDataChange?: () => void;
  /** The bubbles below the gate, reseeded the same way. */
  ukBaseOverviewDataRef: React.MutableRefObject<GeoJSON.FeatureCollection>;
  drawableVenueIds: ReadonlySet<string>;
  /** Visibility-only marks keyed by stable `venue-uk-*` ids. */
  provisionalVenueIds?: ReadonlySet<string> | null;
  venueSignals?: ReadonlyMap<string, VenueSignal>;
  showEstimates?: boolean;
  drinkCategory?: string | null;
  favoritePint?: string | null;
  maxListedPrice?: number | null;
  beerPrices?: ReadonlyMap<string, number>;
  /** The reader's venue kind switches. Null while every kind is on. */
  kindFilter?: UkBaseKindFilter | null;
  /**
   * A non-null lane means the Spoons value lens owns the map, and THIS layer
   * carries it. Most Wetherspoon pubs in the country are base pins rather than
   * curated venues (676 of the 788 the ranking joins), so the lens would be
   * nearly empty without it, which is also why the lens does not suspend this
   * layer the way an experience view does. It stamps two additive properties
   * on the pubs the ranking holds and touches no other pub and no price.
   */
  spoonsValue?: SpoonsValuePinLane | null;
  /**
   * An experience view owns the map. The base layer is UK-wide unpriced pubs,
   * so it answers neither "where can I drink without alcohol" nor "where can I
   * eat" - leaving it on would drown the curated set the view narrowed to.
   * Suspended behaves exactly like being below the zoom gate: the source is
   * emptied and nothing is fetched, so the view costs no payload either.
   */
  suspended?: boolean;
  /**
   * Until the priced pins have painted, the wire belongs to them
   * (lib/mapFirstPinStreams.ts). HELD is not SUSPENDED: a suspended layer is
   * emptied and answers `suspended`, because a view has taken the map away
   * from it; a held one has simply not been asked for yet, keeps its `loading`
   * answer, and streams the moment the pins are on screen.
   */
  held?: boolean;
  scopeKey?: string;
  /**
   * A restored `?sel=venue-uk-*` arrival's id. Resolved cold (hint shard or
   * API) before the viewport stream; the stream path remains a fallback if the
   * cold path has not yet finished. Null when the arrival named no base pub.
   */
  restoreId?: string | null;
  /** Optional `at=` companion; scopes the cold shard fetch to one cell. */
  restoreHint?: UkBaseRestoreHint;
  /** The restored pub, under its current id, and the id the arrival named. */
  onRestorePub?: (pub: UkBasePub, requestedId: string) => void;
  /** Fail closed: id not in the pack, or the pack could not be read. */
  onRestoreFailed?: (reason: UkBaseRestoreFailure, requestedId: string) => void;
  /** The latest `searchable`, for a tap that names a pub by its id. */
  searchableRef?: React.MutableRefObject<UkBasePub[]>;
  onSearchableChange?: (pubs: UkBasePub[]) => void;
  onStatusChange?: (status: UkBaseStreamStatus) => void;
};

/** Current UK base read state and pubs held by the padded map source. */
export type UkBaseStreamState = {
  status: UkBaseStreamStatus;
  count: number;
  /** What the map draws. */
  pubs: UkBasePub[];
  /** What a name can find: `pubs` and the places that the kind switches hide. */
  searchable: UkBasePub[];
};
type PublishedUkBaseStreamState = UkBaseStreamState & { scopeKey: string; visibleIds?: ReadonlySet<string> };
export type UkBaseStreamMode = { scopeKey: string; suspended: boolean };

export function ukBaseStreamModeIsCurrent(
  current: UkBaseStreamMode,
  requested: UkBaseStreamMode,
): boolean {
  return (
    current.scopeKey === requested.scopeKey &&
    current.suspended === requested.suspended
  );
}

const LOADING_UK_BASE_STREAM_STATE: UkBaseStreamState = {
  status: "loading",
  count: 0,
  pubs: [],
  searchable: [],
};
const SUSPENDED_UK_BASE_STREAM_STATE: UkBaseStreamState = {
  status: "suspended",
  count: 0,
  pubs: [],
  searchable: [],
};

function visibleUkBaseStreamState(
  published: PublishedUkBaseStreamState,
  scopeKey: string,
  suspended: boolean,
): UkBaseStreamState {
  if (suspended) return SUSPENDED_UK_BASE_STREAM_STATE;
  if (published.scopeKey !== scopeKey) return LOADING_UK_BASE_STREAM_STATE;
  return {
    status: published.status,
    count: published.count,
    pubs: published.pubs,
    searchable: published.searchable,
  };
}

function nextUkBaseStreamToken(
  generation: { current: number },
  zoom: number,
  minZoom: number,
): number | null {
  const token = ++generation.current;
  return zoom < minZoom ? null : token;
}

/** Invalidate the active viewport read before the camera settle debounce. */
function invalidateUkBaseStreamToken(
  generation: { current: number },
): void {
  generation.current += 1;
}

/**
 * Parse `/api/uk-base/[id]` JSON. Pure so cold-restore tests do not need a
 * network. Rejects anything that is not a well-formed base pub for the
 * requested id, or for the id a refresh re-mapped it to (`formerId`).
 */
export function parseUkBaseRestoreResponse(
  value: unknown,
  expectedId: string,
): UkBasePub | null {
  if (typeof value !== "object" || value === null) return null;
  const { pub, formerId } = value as { pub?: unknown; formerId?: unknown };
  if (typeof pub !== "object" || pub === null) return null;
  const row = pub as Record<string, unknown>;
  const answersExpected = row.id === expectedId || formerId === expectedId;
  if (typeof row.id !== "string" || !answersExpected || !isUkBaseId(row.id)) {
    return null;
  }
  if (typeof row.name !== "string" || row.name.length === 0) return null;
  if (typeof row.lat !== "number" || !Number.isFinite(row.lat)) return null;
  if (typeof row.lng !== "number" || !Number.isFinite(row.lng)) return null;
  const estimate = parseUkBaseEstimate(row.estimate);
  return {
    id: row.id,
    name: row.name,
    ...(row.unnamed === true ? { unnamed: true as const } : {}),
    address: typeof row.address === "string" ? row.address : "",
    lat: row.lat,
    lng: row.lng,
    curatedVenueId:
      typeof row.curatedVenueId === "string" ? row.curatedVenueId : "",
    // The route answers what OSM states. Anything else reads as a pub, the
    // kind this layer held before bars joined it.
    kind: row.kind === "bar" ? "bar" : "pub",
    ...(isIrelandBaseId(row.id) ? { currency: "EUR" as const } : {}),
    ...(isUkBaseListedPint(row.listedPint) ? { listedPint: row.listedPint } : {}),
    ...(estimate ? { estimate } : {}),
  };
}

export async function fetchUkBasePubById(id: string): Promise<{
  pub: UkBasePub | null;
  failure: UkBaseRestoreFailure | null;
}> {
  try {
    const response = await fetch(`/api/uk-base/${encodeURIComponent(id)}`);
    if (response.status === 404) {
      discardBody(response);
      return { pub: null, failure: "missing" };
    }
    if (response.status === 503) {
      discardBody(response);
      return { pub: null, failure: "unavailable" };
    }
    if (!response.ok) {
      discardBody(response);
      return { pub: null, failure: "unavailable" };
    }
    const pub = parseUkBaseRestoreResponse(await response.json(), id);
    return pub
      ? { pub, failure: null }
      : { pub: null, failure: "unavailable" };
  } catch {
    return { pub: null, failure: "unavailable" };
  }
}

/**
 * Cold resolve a restore id: hint-scoped shard first, then the server lookup.
 * Extracted for unit tests so the order (and fail-closed miss) is pinned.
 */
export async function resolveUkBaseRestorePub(
  loader: UkBaseLoader,
  id: string,
  hint: UkBaseRestoreHint,
  fetchById: typeof fetchUkBasePubById = fetchUkBasePubById,
): Promise<{ pub: UkBasePub | null; failure: UkBaseRestoreFailure | null }> {
  if (!isUkBaseId(id)) return { pub: null, failure: "missing" };
  const local = await loader.restorePub(id, hint);
  if (local) return { pub: local, failure: null };
  return fetchById(id);
}

export function useUkBaseStreaming({
  mapRef,
  mapReady,
  applyToMap,
  ukBaseDataRef,
  onDataChange,
  ukBaseOverviewDataRef,
  drawableVenueIds,
  provisionalVenueIds = null,
  venueSignals,
  showEstimates = false,
  drinkCategory = null,
  favoritePint = null,
  maxListedPrice = null,
  beerPrices,
  kindFilter = null,
  spoonsValue = null,
  suspended = false,
  held = false,
  scopeKey = "",
  restoreId = null,
  restoreHint = null,
  onRestorePub,
  onRestoreFailed,
  searchableRef,
  onSearchableChange,
  onStatusChange,
}: Options): UkBaseStreamState {
  const showListedPints = !spoonsValue && !favoritePint && (!drinkCategory || drinkCategory === "beer");
  const loggedPints = useLoggedBasePints(showListedPints && !held && !suspended, venueSignals);
  const loaderRef = useRef<UkBaseLoader | null>(null);
  const restoreIdRef = useRef<string | null>(restoreId);
  const onRestorePubRef = useRef(onRestorePub);
  const onRestoreFailedRef = useRef(onRestoreFailed);
  useEffect(() => {
    onRestorePubRef.current = onRestorePub;
  }, [onRestorePub]);
  useEffect(() => {
    onRestoreFailedRef.current = onRestoreFailed;
  }, [onRestoreFailed]);
  const [published, setPublished] = useState<PublishedUkBaseStreamState>(
    () => ({ scopeKey, status: "loading", count: 0, pubs: [], searchable: [] }),
  );
  const publishedModeRef = useRef({ scopeKey, suspended });
  const estimateEvidence = useMemo(() => {
    const ids: string[] = [];
    const evidence = new Map<string, string>();
    if (showEstimates && !suspended && !spoonsValue && published.scopeKey === scopeKey) {
      for (const pub of published.pubs) {
        if (!pub.estimate || basePubPint(pub) || !published.visibleIds?.has(pub.id)) continue;
        ids.push(pub.id);
        // No signal and no provisional report is the same evidence as an empty pub sheet.
        const signal = venueSignals?.get(pub.id);
        const provisional = Boolean(provisionalVenueIds?.has(pub.id));
        if (signal || provisional) evidence.set(pub.id, JSON.stringify([signal ?? null, provisional]));
      }
    }
    return { ids, evidence };
  }, [published.pubs, published.scopeKey, published.visibleIds, scopeKey, showEstimates, suspended, spoonsValue, venueSignals, provisionalVenueIds]);
  const estimatePresence = useBasePricePresence(estimateEvidence.ids, estimateEvidence.evidence);
  // The answers behind the estimates on the map now. A republish that left them out would
  // rebuild every pin twice: once with no estimates and once to put them back.
  const drawnPresenceRef = useRef<typeof estimatePresence | null>(null);
  const drawnBeerRef = useRef(beerPrices);
  useEffect(() => {
    if (published.scopeKey !== scopeKey || suspended) return;
    drawnPresenceRef.current = showEstimates ? estimatePresence : null;
    drawnBeerRef.current = beerPrices;
    const data = ukBasePubsToGeoJSON(published.pubs, provisionalVenueIds, spoonsValue, drawnPresenceRef.current, beerPrices);
    ukBaseDataRef.current = data;
    onDataChange?.();
    applyToMap("uk-base:data", (map) => {
      writeSourceData(map, "uk-base", data);
    });
  }, [applyToMap, beerPrices, estimatePresence, onDataChange, published.pubs, published.scopeKey, provisionalVenueIds, scopeKey, showEstimates, spoonsValue, suspended, ukBaseDataRef]);
  useUkBaseOverview({
    mapRef,
    mapReady,
    applyToMap,
    dataRef: ukBaseOverviewDataRef,
    minZoom: UK_BASE_MIN_ZOOM,
    held,
    suspended: suspended || kindFilter?.hidesOverview === true,
    maxPintGbp: showListedPints && !beerPrices ? maxListedPrice ?? Infinity : null,
  });

  const publish = useCallback(
    (nextPubs: UkBasePub[], status: UkBaseStreamStatus) => {
      const searchable = ukBasePubsForDrawableVenues(
        basePubsWithLoggedPints(nextPubs, loggedPints),
        drawableVenueIds,
        maxListedPrice,
        showListedPints,
      );
      const drawablePubs = kindFilter
        ? searchable.filter((pub) => pub.id === kindFilter.openedId || !kindFilter.hides(pub))
        : searchable;
      const data =
        drawablePubs.length > 0
          ? ukBasePubsToGeoJSON(drawablePubs, provisionalVenueIds, spoonsValue, drawnPresenceRef.current, drawnBeerRef.current)
          : EMPTY;
      const map = mapRef.current;
      const visibleIds = new Set<string>();
      if (map) {
        const container = map.getContainer();
        for (const pub of drawablePubs) {
          const point = map.project([pub.lng, pub.lat]);
          if (point.x >= 0 && point.y >= 0 && point.x <= container.clientWidth && point.y <= container.clientHeight) visibleIds.add(pub.id);
        }
      }
      ukBaseDataRef.current = data;
      onDataChange?.();
      setPublished({
        scopeKey,
        status,
        count: drawablePubs.length,
        // Keep the padded source rows available for immediate reprojection as
        // the camera moves. PubMapCanvas publishes only rows actually on the
        // rendered canvas, so stale AABB membership never reaches the DOM list
        // or provisional-mark reader while the next shard fetch is debounced.
        pubs: drawablePubs,
        searchable,
        visibleIds,
      });
      applyToMap("uk-base:data", (map) => {
        writeSourceData(map, "uk-base", data);
      });
      return searchable;
    },
    [
      applyToMap,
      drawableVenueIds,
      kindFilter,
      loggedPints,
      mapRef,
      maxListedPrice,
      onDataChange,
      provisionalVenueIds,
      scopeKey,
      showListedPints,
      spoonsValue,
      ukBaseDataRef,
    ],
  );

  // Scope and lens ownership can change without a camera event. Clear the old
  // source before paint so status, list rows and MapLibre pixels never disagree
  // for one frame or survive the 180 ms settle debounce.
  useLayoutEffect(() => {
    const previous = publishedModeRef.current;
    if (previous.scopeKey === scopeKey && previous.suspended === suspended) {
      return;
    }
    publishedModeRef.current = { scopeKey, suspended };
    publish([], suspended ? "suspended" : "loading");
  }, [publish, scopeKey, suspended]);

  // Restore: resolve the pub a link or a card named before (and without) the
  // viewport stream. One-shot per request; stream-path restore below is the
  // fallback only while this is still pending. A new hint is a new request, so
  // a card can name the same pub twice.
  useEffect(() => {
    const wanted = restoreId;
    if (!wanted || !isUkBaseId(wanted)) return;
    restoreIdRef.current = wanted;
    let cancelled = false;
    if (!loaderRef.current) loaderRef.current = createUkBaseLoader();
    void resolveUkBaseRestorePub(
      loaderRef.current,
      wanted,
      restoreHint,
    ).then(({ pub, failure }) => {
      if (cancelled) return;
      if (restoreIdRef.current !== wanted) return;
      if (pub) {
        restoreIdRef.current = null;
        onRestorePubRef.current?.(pub, wanted);
        return;
      }
      if (failure) {
        restoreIdRef.current = null;
        onRestoreFailedRef.current?.(failure, wanted);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [restoreId, restoreHint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Monotonic token: a slow shard fetch that resolves after a later camera
    // move must not overwrite the newer viewport's pins.
    const generation = { current: 0 };

    const stream = () => {
      const current = mapRef.current;
      if (cancelled || !current) return;
      const token = nextUkBaseStreamToken(
        generation,
        current.getZoom(),
        UK_BASE_MIN_ZOOM,
      );
      if (token === null || suspended) {
        publish([], suspended ? "suspended" : "zoom_required");
        return;
      }
      // A HELD lane still answers the camera, because that answer costs no
      // fetch and is true: below the gate is `zoom_required` whether the pins
      // have painted or not. Past the gate it stays `loading` and asks for
      // nothing until the hold ends, when this effect re-runs and streams the
      // camera the reader has by then.
      if (held) return;
      setPublished((current) => ({
        ...current,
        scopeKey,
        status: "loading",
      }));
      if (!loaderRef.current) loaderRef.current = createUkBaseLoader();
      const requestedMode = { scopeKey, suspended };
      const bounds = current.getBounds();
      const viewportBounds = {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      };
      void loaderRef.current
        .pubsForBounds(viewportBounds)
        .then((read) => {
          if (
            cancelled ||
            token !== generation.current ||
            !ukBaseStreamModeIsCurrent(
              publishedModeRef.current,
              requestedMode,
            )
          ) return;
          const searchable = publish(read.pubs, read.status);
          const wanted = restoreIdRef.current;
          if (!wanted) return;
          const hit = searchable.find((pub) => pub.id === wanted);
          if (!hit) return;
          restoreIdRef.current = null;
          onRestorePubRef.current?.(hit, wanted);
        });
    };

    const schedule = () => {
      invalidateUkBaseStreamToken(generation);
      if (timer) clearTimeout(timer);
      timer = setTimeout(stream, STREAM_DEBOUNCE_MS);
    };

    map.on("moveend", schedule);
    map.on("zoomend", schedule);
    // A restored session can open already past the gate, and no move follows.
    schedule();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      map.off("moveend", schedule);
      map.off("zoomend", schedule);
    };
  }, [held, mapReady, mapRef, publish, scopeKey, suspended, ukBaseDataRef]);

  // Suspension answers zero the moment it is set, ahead of the debounce that
  // empties the source, so the list beside the map never outlives the pins.
  const answer = useMemo(() => {
    const state = visibleUkBaseStreamState(published, scopeKey, suspended);
    if (!showEstimates || !estimatePresence.size) return state;
    const labelled = (pubs: UkBasePub[]) => ukBasePubsWithEstimateLabels(pubs, spoonsValue, estimatePresence);
    const pubs = labelled(state.pubs);
    return { ...state, pubs, searchable: state.searchable === state.pubs ? pubs : labelled(state.searchable) };
  }, [published, scopeKey, suspended, showEstimates, estimatePresence, spoonsValue]);
  useEffect(() => {
    if (searchableRef) searchableRef.current = answer.searchable;
    onSearchableChange?.(answer.searchable);
  }, [answer.searchable, onSearchableChange, searchableRef]);
  useEffect(() => {
    onStatusChange?.(answer.status);
  }, [answer.status, onStatusChange]);
  return answer;
}
