"use client";

import { boundsForOpeningView } from "@/lib/mapOpeningBounds";
import { shouldWarmMapIntent } from "@/lib/mapWarmup";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Venue } from "@/lib/venues";
import { createSlimShardLoader, boundsForRadius, boundsNameNowhere, openingLoadViewportFor, type MapBounds, type SlimShardLoader } from "@/lib/slimShards";
import { useInitialSlimShardStart } from "@/components/map/useInitialSlimShardStart";
import { useCanvaslessShardBounds } from "@/components/map/pubmap/useCanvaslessShardBounds";
import { mapRecoveryView } from "@/lib/mapRecovery";
import { type SlimVenue } from "@/lib/venuesSlim";
import { type CityId } from "@/lib/cities";
import { slimVenuesToPins } from "@/lib/slimPins";
import { completeNeighbourhoodCountSlugs } from "@/lib/mapAreaPicker";
import { FIRST_PINS_SEEN_KEY, markPubmaxTiming } from "@/lib/performanceMarks";
import { isCurrentMapResumeRefresh, type MapResumeLiveLoadStatus, readMapResume } from "@/lib/mapResume";
import { mapLoadingHeld, mapLoadingProgressPercent } from "@/lib/mapLoadingCopy";
import { MAP_CANVAS_READINESS_CEILING_MS, mapCanvasAvailability, mapCanvasCeilingArmed, mapCanvasFrameReleased } from "@/lib/mapCanvasAvailability";
import { useMapSecondaryStreamHold } from "@/components/map/useMapSecondaryStreamHold";
import { useMapRingLoads } from "@/components/map/pubmap/useMapRingLoads";
import { MAP_OPENING_PREVIEW_RETRACT_EVENT } from "@/lib/mapOpeningPreview";
import { settledBoundsFor } from "@/lib/pubMap";
import { loadMobileMapShell } from "@/components/map/pubmap/loadMobileMapShell";
import { loadMapCanvas, mapCanvasCodeArrived } from "@/components/map/loadMapCanvas";
import { isMobileViewport, sameSlugSet } from "@/components/map/pubmap/mapSessionSupport";
import type { useMapSession } from "./useMapSession";
import type { useMapPriceInputs } from "./useMapPriceInputs";

function samePinValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!samePinValue(a[i], b[i])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key) || !samePinValue(left[key], right[key])) {
      return false;
    }
  }
  return true;
}

export function useMapViewportData(
  cityId: CityId,
  session: ReturnType<typeof useMapSession>,
  filters: ReturnType<typeof useMapPriceInputs>,
) {
  const {
    city, ukPlaceArrival, ukNationalBrowse, arrivalSearch, initialMapView, openingLocationCancelledRef,
    openingLocationCancelledBeforeResolution, mapResumeSeed, cameraOwnership, shouldResolveOpeningLocation,
    openingLocationResolved, mapResumeSeedConsumedRef, loaded, setLoaded, setLoadedCityId,
    venueIndexAttempt, venueIndexFailed, setVenueIndexFailed, mapCanvasReady, setMapCanvasReady,
    pinsRevealed, resetPinReveal, mapCanvasErrored, mapCanvasModuleFailed, setMapCanvasModuleFailed,
    mapCanvasCeilingLapsedAttempt, setMapCanvasCeilingLapsedAttempt, mapCanvasWatchingAttempt,
    setMapCanvasWatchingAttempt, mapCanvasAttempt, setMapCanvasAttempt, slimPins, setSlimPins,
    setMapResumeUpdating, setMapResumeViewport, mapCameraTouchedRef, openingLoadViewport,
  } = session;
  const { initial: historyView } = session.historyCamera;
  const {
    mapViewport, areaFocus, mapBounds, setMapBounds, settledMapBoundsCityId, setSettledMapBoundsCityId,
    nearbyMapResult, nearbyLoadedPoint, setNearbyLoadedPoint, setVisibleVenueState,
  } = filters;

  // Issue #35 + location-first sharding: paint pins from the slim index cells
  // that intersect the opening viewport (or instantly from the resume
  // snapshot), then stream a neighbouring ring as the camera settles. Full
  // venue detail is still fetched lazily via /api/venue/[id] when inspected.
  //
  // One code path: the shard loader (lib/slimShards.ts) hides fetching, dedup,
  // offline mirroring, and the single-file fallback for cities that ship no
  // manifest (non-London packs behave exactly as before). City switches reset
  // pins asynchronously so we never setState in the effect body.
  const slimLoaderRef = useRef<SlimShardLoader | null>(null);
  const slimLoaderGenerationRef = useRef(0);
  const initialShardLoadStartedRef = useRef(false);
  const initialShardLoadSettledRef = useRef(false);
  const liveShardLoadStatusRef = useRef<MapResumeLiveLoadStatus>("pending");
  const liveShardRowsCommittedRef = useRef(false);
  const latestMapBoundsRef = useRef<MapBounds | null>(null);
  const latestMapBoundsCityRef = useRef<CityId | null>(null);
  // The door canvas bounds come through, read through a ref so effects that
  // hand it bounds do not re-arm every time the callback is rebuilt.
  const handleMapBoundsChangeRef = useRef<((bounds: MapBounds) => void) | null>(null);
  const activeMapCityIdRef = useRef(cityId);
  useEffect(() => {
    activeMapCityIdRef.current = cityId;
  }, [cityId]);
  const targetViewportLoadStartedRef = useRef(false);
  const [deferInitialSpatialLoad] = useState(() => {
    try {
      return window.localStorage.getItem(FIRST_PINS_SEEN_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const openingLocationBounds =
    settledBoundsFor(mapBounds, settledMapBoundsCityId, cityId);
  const {
    ready: initialShardReady,
    viewport: initialShardViewport,
    readStart: readInitialShardStart,
  } = useInitialSlimShardStart({
    openingLocationResolved,
    openingLocationCancelled: openingLocationCancelledBeforeResolution,
    openingLocationSettled: openingLocationBounds !== null,
    deferInitialSpatialLoad,
    initialMapView,
    openingLoadViewport,
    settledBounds: openingLocationBounds,
  });
  const recoveryView = mapRecoveryView({ nearby: nearbyMapResult, nearbyRead: nearbyLoadedPoint, cityId, focus: areaFocus, settled: mapViewport, settledCityId: settledMapBoundsCityId, opening: initialShardViewport });
  // Which night areas the loader can vouch a complete pub count for. A shard
  // can land carrying no pin this map had not already seen, so this is refreshed
  // off the LOADER settling rather than off the pins changing.
  const [completeCountSlugs, setCompleteCountSlugs] =
    useState<ReadonlySet<string> | null>(null);

  // Merge lazily-loaded shard venues into the painted pins, dedup by id. A
  // no-op update returns the previous array so React skips a re-render.
  const refreshCountCoverage = useCallback(() => {
    const loader = slimLoaderRef.current;
    if (!loader) return;
    const next = completeNeighbourhoodCountSlugs(cityId, (bounds) =>
      loader.coverageComplete(bounds),
    );
    setCompleteCountSlugs((held) => (sameSlugSet(held, next) ? held : next));
  }, [cityId]);

  const pubsLoadedWithin = useCallback((lat: number, lng: number, km: number) =>
    slimLoaderRef.current?.coverageComplete(boundsForRadius(lat, lng, km)) === true, []);

  const pubsInViewDelivered = useCallback((bounds: MapBounds) => slimLoaderRef.current?.rowsDelivered(bounds) === true, []);

  const mergeSlimVenues = useCallback((rows: SlimVenue[]) => {
    if (rows.length === 0) return;
    liveShardRowsCommittedRef.current = true;
    setSlimPins((prev) => {
      const byId = new Map(prev.map((pin) => [pin.id, pin]));
      let changed = false;
      for (const pin of slimVenuesToPins(rows)) {
        const current = byId.get(pin.id);
        if (!current || !samePinValue(current, pin)) {
          byId.set(pin.id, pin);
          changed = true;
        }
      }
      return changed ? Array.from(byId.values()) : prev;
    });
  }, [setSlimPins]);

  // A canvas that reports itself no longer ready has been torn down and is
  // re-initialising (Retry, soft retry, context loss). Its painted pins are
  // gone with it, so the reveal latch drops and the held frame comes back
  // until the next paint announces itself.
  const handleMapCanvasReady = useCallback(
    (ready: boolean) => {
      setMapCanvasReady(ready);
      if (!ready) resetPinReveal();
    },
    [setMapCanvasReady, resetPinReveal],
  );

  const mapLoadingStage = useMemo(
    () => ({
      pinsRevealed,
      canvasReady: mapCanvasReady,
      slimLoaded: loaded,
      slimPinCount: slimPins.length,
      // /map?uk=1 never reads the curated index, so the frame waits on the
      // basemap reveal alone.
      pubsDeferredUntilZoom: ukNationalBrowse,
    }),
    [pinsRevealed, mapCanvasReady, loaded, slimPins.length, ukNationalBrowse],
  );
  const mapLoadingProgress = mapLoadingProgressPercent(mapLoadingStage);
  const mapCanvasAvailabilityState = mapCanvasAvailability({
    moduleFailed: mapCanvasModuleFailed,
    canvasOwnsFailure: mapCanvasErrored,
    canvasReady: mapCanvasReady,
    ceilingLapsed: mapCanvasCeilingLapsedAttempt === mapCanvasAttempt,
  });
  const mapCanvasUnavailable = mapCanvasAvailabilityState.status === "unavailable";
  // A map that cannot draw never reveals pins. Retract the opening prices so
  // they cannot cover its fallback, including when the readiness ceiling lapses.
  useEffect(() => {
    if (!mapCanvasUnavailable && !mapCanvasErrored && !venueIndexFailed) return;
    window.dispatchEvent(new Event(MAP_OPENING_PREVIEW_RETRACT_EVENT));
  }, [mapCanvasUnavailable, mapCanvasErrored, venueIndexFailed]);
  // Until the pins have painted, the wire belongs to the pins. The rule and the
  // measurement that produced it are lib/mapFirstPinStreams.ts; this is the one
  // place the answer is derived, and the canvas takes it as a prop rather than
  // keeping a second copy.
  const secondaryStreamsHeld = useMapSecondaryStreamHold({
    pinsRevealed,
    canvasUnavailable: mapCanvasUnavailable, canvasErrored: mapCanvasErrored,
  });
  const { scheduleRingLoad, viewShardsLanding, awaitViewShards, settleViewShards } = useMapRingLoads({
    secondaryStreamsHeld,
    refs: {
      slimLoaderRef,
      slimLoaderGenerationRef,
      targetViewportLoadStartedRef,
      latestMapBoundsRef,
      latestMapBoundsCityRef,
      activeMapCityIdRef,
    },
    mergeSlimVenues,
    refreshCountCoverage,
  });
  const mapCanvasCeilingRunning = mapCanvasCeilingArmed({
    moduleFailed: mapCanvasModuleFailed,
    canvasOwnsFailure: mapCanvasErrored,
    canvasReady: mapCanvasReady,
    canvasWatching: mapCanvasWatchingAttempt === mapCanvasAttempt,
  });
  const handleMapCanvasConstructed = useCallback(() => {
    setMapCanvasWatchingAttempt(mapCanvasAttempt);
    if (isMobileViewport() && shouldWarmMapIntent(navigator)) void loadMobileMapShell().catch(() => {});
  }, [setMapCanvasWatchingAttempt, mapCanvasAttempt]);
  const handleMapCanvasModuleFailed = useCallback(() => {
    setMapCanvasModuleFailed(true);
  }, [setMapCanvasModuleFailed]);
  // The bundler caches a failed module until the document reloads.
  const retryMapCanvas = useCallback(() => {
    if (mapCanvasModuleFailed) {
      window.location.reload();
      return;
    }
    setMapCanvasAttempt((attempt) => attempt + 1);
  }, [setMapCanvasAttempt, mapCanvasModuleFailed]);
  // The bounded readiness timeout. A canvas that never answers used to hold the
  // loading frame, and with it the whole phone shell, indefinitely: every other
  // watchdog is armed by the canvas itself, so a mount that never gets that far
  // has nothing watching it. mapCanvasCeilingArmed owns the construction
  // handoff and stop conditions. Each attempt starts a fresh clock.
  useEffect(() => {
    if (!mapCanvasCeilingRunning) return;
    const attempt = mapCanvasAttempt;
    const timer = window.setTimeout(
      () => setMapCanvasCeilingLapsedAttempt(attempt),
      MAP_CANVAS_READINESS_CEILING_MS,
    );
    return () => window.clearTimeout(timer);
  }, [setMapCanvasCeilingLapsedAttempt, mapCanvasCeilingRunning, mapCanvasAttempt]);
  // Code still on the wire when the ceiling lapsed has not failed. The map
  // starts when it lands, in place of the card, with no Retry. A retry on a
  // timer instead made the first pin 1.3 s later on regular 3G.
  const mapCanvasTimedOut =
    mapCanvasAvailabilityState.status === "unavailable" && mapCanvasAvailabilityState.reason === "timeout";
  useEffect(() => {
    if (!mapCanvasTimedOut || mapCanvasCodeArrived()) return;
    let current = true;
    void loadMapCanvas().then(
      () => {
        if (current) setMapCanvasAttempt((attempt) => attempt + 1);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [mapCanvasTimedOut, setMapCanvasAttempt]);

  useEffect(() => {
    if (
      !initialShardReady &&
      !arrivalSearch &&
      !ukPlaceArrival &&
      !ukNationalBrowse
    ) {
      return;
    }
    const initialShardStart = readInitialShardStart();
    let cancelled = false;
    const loaderGeneration = ++slimLoaderGenerationRef.current;
    const loader = createSlimShardLoader(cityId, {
      bypassInFlight: venueIndexAttempt > 0,
      deferSpatial: deferInitialSpatialLoad,
    });
    const isCurrentLoader = () =>
      !cancelled &&
      slimLoaderRef.current === loader &&
      slimLoaderGenerationRef.current === loaderGeneration;
    slimLoaderRef.current = loader;
    initialShardLoadStartedRef.current = false;
    initialShardLoadSettledRef.current = false;
    liveShardLoadStatusRef.current = "pending";
    liveShardRowsCommittedRef.current = false;
    targetViewportLoadStartedRef.current = false;
    const preserveSyncResume =
      !mapResumeSeedConsumedRef.current && Boolean(mapResumeSeed);
    mapResumeSeedConsumedRef.current = true;
    let resumeRefreshVersion = 0;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      awaitViewShards();
      setNearbyLoadedPoint(null);
      setVenueIndexFailed(false);
      setCompleteCountSlugs(null);
      if (!preserveSyncResume) {
        setLoaded(false);
        setLoadedCityId(null);
        setSlimPins([]);
        setMapResumeViewport(historyView);
        setMapResumeUpdating(false);
      }
    });
    if (
      !arrivalSearch &&
      !ukPlaceArrival &&
      !ukNationalBrowse &&
      initialShardReady
    ) {
      // A viewport that names nowhere, such as a country-wide restored
      // session, is answered with the city view. Reading shards from it asked
      // for the entire city before the map was interactive (lib/slimShards.ts
      // openingLoadViewportFor).
      const openingBounds =
        initialShardStart.settledBounds ??
        boundsForOpeningView(
          openingLoadViewportFor(initialShardStart.viewport, city.mapView),
        );
      const startInitialLoad = (bounds: MapBounds) => {
        if (!isCurrentLoader() || initialShardLoadStartedRef.current) return;
        initialShardLoadStartedRef.current = true;
        awaitViewShards();
        void loader.initialResult(bounds)
          .then((result) => {
            if (!isCurrentLoader()) return;
            const rows = result.rows;
            liveShardLoadStatusRef.current = result.status;
            setVenueIndexFailed(result.status !== "ready");
            mergeSlimVenues(rows);
            if (rows.length > 0) {
              markPubmaxTiming("pubmax:first-pins");
              markPubmaxTiming("pubmax:slim-venues-ready");
            }
            initialShardLoadSettledRef.current = true;
            resumeRefreshVersion += 1;
            setLoadedCityId(cityId);
            setLoaded(true);
            setMapResumeUpdating(false);
            initialShardLoadStartedRef.current = result.status === "ready";
            if (result.status !== "ready") settleViewShards();
            if (result.status === "ready") {
              const targetBounds =
                latestMapBoundsCityRef.current === cityId
                  ? latestMapBoundsRef.current
                  : null;
              if (
                isCurrentLoader() &&
                targetBounds &&
                !targetViewportLoadStartedRef.current
              ) {
                scheduleRingLoad(loader, targetBounds);
              }
            }
            refreshCountCoverage();
          })
          .catch(() => {
            if (!isCurrentLoader()) return;
            liveShardLoadStatusRef.current = "unavailable";
            initialShardLoadSettledRef.current = true;
            settleViewShards();
            setVenueIndexFailed(true);
            setLoadedCityId(cityId);
            setLoaded(true);
            setMapResumeUpdating(false);
            initialShardLoadStartedRef.current = false;
          });
      };

      const cameraReadIsCurrent = historyView ? () => false : cameraOwnership.checkpoint();
      if (mapResumeSeed) {
        void readMapResume(cityId).then((snapshot) => {
          if (
            !isCurrentLoader() ||
            !snapshot ||
            !cameraReadIsCurrent() ||
            mapCameraTouchedRef.current ||
            snapshot.savedAt <= mapResumeSeed.savedAt ||
            liveShardRowsCommittedRef.current
          ) return;
          const refreshVersion = ++resumeRefreshVersion;
          if (!snapshot.viewport) return;
          setMapResumeViewport(snapshot.viewport);
          setMapResumeUpdating(true);
          const resumeBounds = boundsForOpeningView(snapshot.viewport);
          void loader.initial(resumeBounds)
            .then((rows) => {
              if (
                !isCurrentLoader() ||
                !isCurrentMapResumeRefresh(
                  liveShardLoadStatusRef.current,
                  liveShardRowsCommittedRef.current,
                  resumeRefreshVersion,
                  refreshVersion,
                )
              ) return;
              mergeSlimVenues(rows);
              refreshCountCoverage();
              if (resumeRefreshVersion === refreshVersion) setMapResumeUpdating(false);
            })
            .catch(() => {
              if (isCurrentLoader() && resumeRefreshVersion === refreshVersion) {
                setMapResumeUpdating(false);
              }
            });
        });
        startInitialLoad(openingBounds);
      } else {
        startInitialLoad(openingBounds);
        void readMapResume(cityId)
          .then((snapshot) => {
            if (
              !isCurrentLoader() ||
              !snapshot ||
              liveShardRowsCommittedRef.current
            ) return;
            setSlimPins(slimVenuesToPins(snapshot.rows));
            setLoadedCityId(cityId);
            setLoaded(true);
            markPubmaxTiming("pubmax:first-pins");
            markPubmaxTiming("pubmax:slim-venues-ready");
            if (!cameraReadIsCurrent() || mapCameraTouchedRef.current || !snapshot.viewport) {
              setMapResumeUpdating(false);
              return;
            }
            setMapResumeViewport(snapshot.viewport);
            const refreshVersion = ++resumeRefreshVersion;
            setMapResumeUpdating(true);
            void loader.initial(boundsForOpeningView(snapshot.viewport))
              .then((rows) => {
                if (
                  !isCurrentLoader() ||
                  !isCurrentMapResumeRefresh(
                    liveShardLoadStatusRef.current,
                    liveShardRowsCommittedRef.current,
                    resumeRefreshVersion,
                    refreshVersion,
                  )
                ) return;
                mergeSlimVenues(rows);
                refreshCountCoverage();
                if (resumeRefreshVersion === refreshVersion) setMapResumeUpdating(false);
              })
              .catch(() => {
                if (isCurrentLoader() && resumeRefreshVersion === refreshVersion) {
                  setMapResumeUpdating(false);
                }
              });
          });
      }
    } else if (latestMapBoundsCityRef.current === cityId && latestMapBoundsRef.current) {
      // An arrival lane reads from the canvas's report, and a camera at rest
      // sends no new one. A rerun such as Retry starts from the last report.
      const reported = latestMapBoundsRef.current;
      queueMicrotask(() => {
        if (isCurrentLoader()) handleMapBoundsChangeRef.current?.(reported);
      });
    }
    return () => {
      cancelled = true;
      if (slimLoaderGenerationRef.current === loaderGeneration) {
        slimLoaderGenerationRef.current += 1;
      }
      if (slimLoaderRef.current === loader) slimLoaderRef.current = null;
      initialShardLoadStartedRef.current = false;
      initialShardLoadSettledRef.current = false;
      liveShardLoadStatusRef.current = "pending";
      liveShardRowsCommittedRef.current = false;
      targetViewportLoadStartedRef.current = false;
    };
  }, [mapResumeSeedConsumedRef, setLoaded, setLoadedCityId, setMapResumeUpdating, setMapResumeViewport, setNearbyLoadedPoint, setSlimPins, setVenueIndexFailed, arrivalSearch, awaitViewShards, cameraOwnership, city.mapView, cityId, deferInitialSpatialLoad, historyView, initialShardReady, initialShardViewport, mapCameraTouchedRef, mapResumeSeed, mergeSlimVenues, readInitialShardStart, refreshCountCoverage, scheduleRingLoad, settleViewShards, ukNationalBrowse, ukPlaceArrival, venueIndexAttempt]);

  const mapRecoverySlow = useCanvaslessShardBounds(handleMapBoundsChangeRef, {
    canvasUnavailable: mapCanvasUnavailable, canvasErrored: mapCanvasErrored,
    canvasAttempt: mapCanvasAttempt,
    waiting: !pinsRevealed, scopeKey: cityId,
    viewport: recoveryView,
    cityView: city.mapView,
  });

  // Lazy outer shards: whenever the map settles on a viewport, load the shards
  // it intersects and merge their pins. The loader skips shards whose rows
  // were delivered, but waits for undelivered shards already in flight. Failed
  // shards remain eligible for retry, so partial results do not prevent recovery.
  const handleMapBoundsChange = useCallback(
    (bounds: MapBounds) => {
      if (activeMapCityIdRef.current !== cityId) return;
      if (
        shouldResolveOpeningLocation &&
        !openingLocationResolved &&
        !openingLocationCancelledRef.current
      ) return;
      // MapLibre reports its own maxBounds as the visible bounds until the
      // camera settles on the city, so a cold open briefly says it is looking
      // at the whole United Kingdom. Those bounds name no place, and a shard
      // read taken from them asked for all 244 London cells before the map was
      // interactive (lib/slimShards.ts boundsNameNowhere). The bar's own place
      // claim is measured from this camera too, so it is dropped here, at the
      // one door both the ring lane and the first load come through, rather
      // than in each of them.
      if (boundsNameNowhere(bounds)) return;
      latestMapBoundsRef.current = bounds;
      latestMapBoundsCityRef.current = cityId;
      setSettledMapBoundsCityId(cityId);
      // Same settled camera the place claim is measured against, so the name in
      // the bar can never describe a view the reader has already left.
      setMapBounds((current) =>
        current &&
        current.west === bounds.west &&
        current.east === bounds.east &&
        current.south === bounds.south &&
        current.north === bounds.north
          ? current
          : bounds,
      );
      const loader = slimLoaderRef.current;
      if (!loader) return;
      const loaderGeneration = slimLoaderGenerationRef.current;
      const isCurrentLoader = () =>
        slimLoaderRef.current === loader &&
        slimLoaderGenerationRef.current === loaderGeneration;
      if (!isCurrentLoader()) return;
      const firstLoad = !initialShardLoadStartedRef.current;
      if (!firstLoad && !initialShardLoadSettledRef.current) return;
      if (!firstLoad) {
        scheduleRingLoad(loader, bounds);
        return;
      }
      initialShardLoadStartedRef.current = true;
      initialShardLoadSettledRef.current = false;
      awaitViewShards();
      void loader.initialResult(bounds)
        .then((result) => {
          if (!isCurrentLoader()) return;
          const rows = result.rows;
          liveShardLoadStatusRef.current = result.status;
          setVenueIndexFailed(result.status !== "ready");
          mergeSlimVenues(rows);
          if (firstLoad && rows.length > 0) {
            markPubmaxTiming("pubmax:first-pins");
            markPubmaxTiming("pubmax:slim-venues-ready");
          }
          if (firstLoad) {
            initialShardLoadSettledRef.current = true;
            setLoadedCityId(cityId);
            setLoaded(true);
            setMapResumeUpdating(false);
            initialShardLoadStartedRef.current = result.status === "ready";
            if (result.status === "ready" && isCurrentLoader()) {
              scheduleRingLoad(loader, latestMapBoundsRef.current ?? bounds);
            } else {
              settleViewShards();
            }
          }
          refreshCountCoverage();
        })
        .catch(() => {
          if (!isCurrentLoader()) return;
          liveShardLoadStatusRef.current = "unavailable";
          if (firstLoad) {
            initialShardLoadSettledRef.current = true;
            settleViewShards();
            setVenueIndexFailed(true);
            setLoadedCityId(cityId);
            setLoaded(true);
            setMapResumeUpdating(false);
          }
          // Keep loaded shards; a later moveend retries this one.
          if (firstLoad) initialShardLoadStartedRef.current = false;
        });
    },
    [
      openingLocationCancelledRef, setLoaded, setLoadedCityId, setMapBounds, setMapResumeUpdating, setSettledMapBoundsCityId, setVenueIndexFailed,
      awaitViewShards,
      cityId,
      mergeSlimVenues,
      openingLocationResolved,
      refreshCountCoverage,
      scheduleRingLoad,
      settleViewShards,
      shouldResolveOpeningLocation,
    ],
  );
  useEffect(() => {
    handleMapBoundsChangeRef.current = handleMapBoundsChange;
  }, [handleMapBoundsChange]);
  const handleVisibleVenueIdsChange = useCallback(
    (membership: {
      curatedVenueIds: string[];
      ukBasePubIds: string[];
      londonRestaurantIds: string[];
      projectionVenues: Venue[];
    }) => {
      setVisibleVenueState({ cityId, ...membership });
    },
    [setVisibleVenueState, cityId],
  );

  const mapLoadingActive =
    !mapCanvasErrored &&
    !mapCanvasFrameReleased(mapCanvasAvailabilityState) &&
    mapLoadingHeld(mapLoadingStage);

  return {
    slimLoaderRef, slimLoaderGenerationRef, liveShardLoadStatusRef, initialShardReady, recoveryView,
    completeCountSlugs, refreshCountCoverage, pubsLoadedWithin, pubsInViewDelivered, mergeSlimVenues, handleMapCanvasReady, mapLoadingProgress,
    mapCanvasAvailabilityState, mapCanvasUnavailable, secondaryStreamsHeld, viewShardsLanding,
    handleMapCanvasConstructed, handleMapCanvasModuleFailed, retryMapCanvas, mapRecoverySlow,
    handleMapBoundsChange, handleVisibleVenueIdsChange, mapLoadingActive,
  };
}
