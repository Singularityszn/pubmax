"use client";

import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { warmMapEngine } from "@/lib/mapEngineWarm";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type SunChaserMap } from "@/components/map/sunChaser/SunChaserLayer";
import { type Venue } from "@/lib/venues";
import { readPreferredCity, writePreferredCity } from "@/lib/cityPreference";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { readMapChosenArea } from "@/lib/mapChosenArea";
import { openingPlaceFor } from "@/lib/mapOpeningPlace";
import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";
import { openingLocationCancellationAfterAttempt } from "@/lib/slimShards";
import { DEFAULT_CITY_ID, getCity, type CityId } from "@/lib/cities";
import { slimVenuesToPins } from "@/lib/slimPins";
import { type ZonePintIndex } from "@/lib/zones";
import { useCityStoryCatalog } from "@/components/map/useCityStoryCatalog";
import { mapSeedNeedsCuratedCrawlLookup } from "@/lib/mapSeedCrawlPolicy";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { readMapResumeSync } from "@/lib/mapResume";
import { readOpeningMapLocation, resolveMapOpeningView, type MapOpeningLocation } from "@/lib/mapOpeningLocation";
import { latchMapReaderLocationWatch } from "@/lib/mapReaderPosition";
import { LONDON_MAP_TITLE, resolveMapDisplayName } from "@/lib/mapDisplayName";
import { useMapHistoryCamera } from "./useMapHistoryCamera";
import { useMapOpeningArrival } from "@/components/map/useMapOpeningArrival";
import { useMapOpeningCamera } from "@/components/map/useMapOpeningCamera";
import { usePrivateMapCamera } from "@/components/map/usePrivateMapCamera";
import { mapAreaOpeningView } from "@/lib/mapAreaArrival";
import { useMapPinsRevealed } from "@/components/map/useMapPinsRevealed";
import { shouldOpenPlanningInitially } from "@/lib/mapArrival";
import { readMobileMapSession, type MapViewportSnapshot } from "@/lib/mobileShell";
import { buildMapSeed, ukBaseRestoreFor, openingViewportFrom, restoredSessionFrame, type MapSeed } from "@/lib/pubMap";
import { explicitMapIntent } from "@/lib/explicitMapIntent";
import { ukPlaceMapView, type UkPlaceMapArrival } from "@/lib/ukPlaceSearch";
import { isUkNationalBrowse, UK_NATIONAL_MAP_VIEW } from "@/lib/ukNationalBrowse";
import { readPlanningIntent } from "@/lib/planningIntent";
import { currentSearch, subscribeDesktopRailViewport, desktopRailViewportSnapshot, LOCATION_FIRST_ZOOM } from "@/components/map/pubmap/mapSessionSupport";
import { usePhoneLayout } from "@/lib/usePhoneLayout";

export type MapEntry = {
  cityId?: CityId;
  /**
   * Server-resolved uncovered-place arrival. Frozen at mount like every other
   * arrival read. It arrives as a prop rather than being parsed out of
   * location.search here because the name is printed as our own copy, so it
   * must come from our own place index, and because a soft navigation can hand
   * this component an empty search string at mount.
   */
  placeArrival?: UkPlaceMapArrival | null;
  /**
   * Explicit UK-wide browse (`/map?uk=1`). Opens at a national overview; pubs
   * appear once the camera crosses the base zoom gate. Never invents prices.
   */
  nationalBrowse?: boolean;
  /**
   * The published fare-zone medians, rolled up server-side from the whole slim
   * index (`loadZonePintIndex`), the same figures /pint-index prints. Absent,
   * the map falls back to the venues it has loaded so far.
   */
  zonePintIndex?: ZonePintIndex | null;
};
const SELF_OPENED_CITY_KEY = "pubmax:self-opened-city:v1";

export function useMapSession(
  cityId: CityId,
  { placeArrival = null, nationalBrowse = false }: MapEntry,
) {
  const city = getCity(cityId);
  const [ukPlaceArrival] = useState(() => placeArrival);
  const [ukNationalBrowse] = useState(
    () => nationalBrowse || isUkNationalBrowse(currentSearch()),
  );
  // The canvas hands over its camera reset only while the camera is off the
  // city's attitude; the phone Layers tab always shows Reset view, disabled
  // while it holds none.
  const [cameraReset, setCameraReset] = useState<{ run: () => void } | null>(null);
  const handleCameraResetChange = useCallback((run: (() => void) | null) => {
    setCameraReset(run ? { run } : null);
  }, []);
  const { search: arrivalSearch, frame: arrival, area: namedAreaArrival } = useMapOpeningArrival({
    placeArrival: ukPlaceArrival,
    nationalBrowse: ukNationalBrowse,
    cityId,
    cityDisplayName: city.displayName,
  });
  const namedAreaViewport = useMemo(
    () => mapAreaOpeningView(namedAreaArrival, city.mapView),
    [city.mapView, namedAreaArrival],
  );
  const historyCamera = useMapHistoryCamera(cityId, !arrivalSearch, !ukPlaceArrival && !ukNationalBrowse);
  const mapOpeningNeedsResolution = arrival.needsOpeningResolution && !historyCamera.initial;
  const [initialMapView] = useState<MapViewportSnapshot>(() => {
    if (namedAreaViewport) return namedAreaViewport;
    if (ukPlaceArrival) return ukPlaceMapView(ukPlaceArrival, city.mapView);
    if (ukNationalBrowse) {
      return {
        ...UK_NATIONAL_MAP_VIEW,
        pitch: city.mapView.pitch ?? 0,
        bearing: city.mapView.bearing ?? 0,
      };
    }
    if (mapOpeningNeedsResolution) return { ...city.mapView, bearing: 0 };
    return city.mapView;
  });
  const mobileViewport = usePhoneLayout();
  const openingLocationCancelledRef = useRef(false);
  const [
    openingLocationCancelledBeforeResolution,
    setOpeningLocationCancelledBeforeResolution,
  ] = useState(false);
  const railViewport = useSyncExternalStore(
    subscribeDesktopRailViewport,
    desktopRailViewportSnapshot,
    () => false,
  );
  const isLondon = arrival.isLondon;
  const mapDisplayName = resolveMapDisplayName({
    placeName: arrival.placeName,
    ukNationalBrowse: arrival.limitedCoverage,
    cityDisplayName: city.displayName,
  });
  useEffect(() => {
    if (!arrival.limitedCoverage || arrival.placeName) return;
    // Next can install the cached title after mount or restore it on a map URL update.
    let original = "";
    let title = "";
    const syncTitle = () => {
      if (!document.title.startsWith(LONDON_MAP_TITLE)) return;
      original = document.title;
      title = original.replace(LONDON_MAP_TITLE, `${mapDisplayName} pub map`);
      document.title = title;
    };
    syncTitle();
    const observer = new MutationObserver(syncTitle);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      if (title && document.title === title) document.title = original;
    };
  }, [arrival.limitedCoverage, arrival.placeName, mapDisplayName]);

  const searchParams = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    markPubmaxTiming("pubmax:map-chunk-ready");
    warmMapEngine();
  }, []);
  // Deep-link /map/<city> (and CitySwitcher arrivals) stick as the Map/Drop
  // preference so the next tab tap does not bounce back to London.
  // A map that opened by itself is nobody's choice of city, so it saves none.
  const [savedCity] = useState(readPreferredCity);
  useEffect(() => {
    const openedByItself = cityId === DEFAULT_CITY_ID
      ? !readPreferredCity()
      : safeStorageGet(safeSessionStorage(), SELF_OPENED_CITY_KEY) === cityId;
    if (!openedByItself) writePreferredCity(cityId);
  }, [cityId]);
  // Seed the crawl from the shareable URL (falls back to defaults / honors
  // ?style=heritage from the landing page). Lazy useState keeps this off effects
  // and avoids a mount-only useMemo the React Compiler cannot preserve.
  // URL is the only share/restore source — do NOT resurrect a previous hand-built
  // crawl from localStorage on a clean /map tab click (that bloated the address
  // bar with stale ?mode=build&pubs=… every time someone returned to Map).
  // One frozen incoming query owns the seed and restoration decisions.
  const [seed] = useState<MapSeed>(() => buildMapSeed(arrivalSearch, cityId));
  const [restoredMobileSession] = useState(() => {
    if (arrivalSearch) return null;
    const saved = readMobileMapSession();
    return saved?.cityId === cityId ? saved : null;
  });
  // §4.5: did the page arrive with any crawl-shaping URL param (a shared/deep
  // link)? Captured ONCE at mount — useCrawlUrlSync starts writing mode/style back
  // to the URL after ~300ms, so re-reading location.search later would be wrong.
  // If any of these are present, the arrival is intentional and we never onboard.
  // §4.7 shared onboarding intent: the generic first-run tour and this curated
  // "Start with a story" overlay consume the SAME answer, so an intentional Map
  // arrival never gets a tour/onboarding stacked over it. A valid
  // PlanningIntent is always explicit Map intent.
  const [explicitArrivalIntent] = useState(() =>
    explicitMapIntent({
      search: arrivalSearch,
      planningIntent: readPlanningIntent(),
      restoredMobileSession,
    }),
  );
  const [mapResumeSeed] = useState(() =>
    arrivalSearch ? null : readMapResumeSync(cityId),
  );
  const { cameraOwnership, invalidatePrivateCamera, shouldResolveOpeningLocation } = usePrivateMapCamera({
    cityId,
    mapResumeSeed,
    restoredMobileSession,
    needsOpeningResolution: mapOpeningNeedsResolution,
  });
  const [grantedOpeningLocation, setGrantedOpeningLocation] =
    useState<MapOpeningLocation | null>(null);
  const [openingLocationPromptActive, setOpeningLocationPromptActive] = useState(false);
  const [openingLocationResolved, setOpeningLocationResolved] = useState(
    !shouldResolveOpeningLocation,
  );
  const cancelOpeningLocation = useCallback(() => {
    const nextCancellation = openingLocationCancellationAfterAttempt({
      openingLocationResolved,
      openingLocationCancelledBeforeResolution,
    });
    if (
      nextCancellation === openingLocationCancelledBeforeResolution
    ) return;
    openingLocationCancelledRef.current = true;
    setOpeningLocationCancelledBeforeResolution(nextCancellation);
  }, [openingLocationCancelledBeforeResolution, openingLocationResolved]);
  useEffect(() => {
    if (!shouldResolveOpeningLocation) return;
    invalidatePrivateCamera();
    let cancelled = false;
    // A tap or a key means the reader is already choosing: a search, a pub, a sheet or an area.
    let readerActed = false;
    const noteReaderActed = () => { readerActed = true; };
    window.addEventListener("pointerdown", noteReaderActed, true);
    window.addEventListener("keydown", noteReaderActed, true);
    void readOpeningMapLocation(undefined, {
      onlyIfGranted: true,
      onPermissionPrompt: () => {
        if (!cancelled) setOpeningLocationPromptActive(true);
      },
    }).then((location) => {
      if (cancelled) return;
      if (location) latchMapReaderLocationWatch();
      const chosenArea = readMapChosenArea();
      const place = location && !openingLocationCancelledRef.current
        ? openingPlaceFor({
            cityId, location, savedCity,
            placeChosen: readerActed || Boolean(window.location.search) ||
              document.activeElement instanceof HTMLInputElement || Boolean(readPlanningIntent()) ||
              (chosenArea !== null && chosenArea.kind !== "near-me"),
          })
        : null;
      if (place === "here") {
        invalidatePrivateCamera();
        setGrantedOpeningLocation(location);
      } else if (place) {
        // A saved city is the reader's choice, so its own map saves it again.
        if (savedCity) safeStorageRemove(safeSessionStorage(), SELF_OPENED_CITY_KEY);
        else try { safeSessionStorage()?.setItem(SELF_OPENED_CITY_KEY, place); } catch {
          // Without the note this open saves the city, as any city link does.
        }
        // This map keeps loading, so a page that fails to open leaves no dead end.
        router.replace<string>(cityAwareMapPath(place));
      }
      setOpeningLocationPromptActive(false);
      setOpeningLocationResolved(true);
    });
    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", noteReaderActed, true);
      window.removeEventListener("keydown", noteReaderActed, true);
    };
  }, [cityId, invalidatePrivateCamera, router, savedCity, shouldResolveOpeningLocation]);
  // Everything this arrival already knows, read once. Every field below is a
  // lazy `useState` initialiser: taken on mount and ignored on every later
  // render, so one memoised read is the same answer seven separate optional
  // chains used to give.
  const restoredSession = useMemo(
    () =>
      restoredSessionFrame({
        seed,
        restoredSession: restoredMobileSession,
        resumeSeed: mapResumeSeed,
        cityId,
        search: arrivalSearch,
        shouldOpenPlanningInitially,
      }),
    [arrivalSearch, cityId, mapResumeSeed, restoredMobileSession, seed],
  );
  // A restored /map?sel=venue-uk-* arrival: the base pub's id, plus the `at=`
  // location hint the selecting tap wrote alongside sel when the link has one.
  // The selection comes from the URL or a resume seed. The hint is optional:
  // without it the cold restore asks /api/uk-base/[id] and an id nothing knows
  // ends in the unknown-pub notice rather than a skeleton.
  const [ukBaseRestore, setUkBaseRestore] = useState(() =>
    ukBaseRestoreFor(restoredSession.selectedVenueId, currentSearch()),
  );
  const mapResumeSeedConsumedRef = useRef(false);
  // `loaded` means the slim map index has settled. Source datasets are not
  // fetched on /map mount; full details arrive lazily per selected venue.
  const [loaded, setLoaded] = useState(Boolean(mapResumeSeed));
  // Story catalogs are secondary to the slim index and pin-price path. A
  // shared story URL still loads them immediately so its claim is ready on
  // arrival; a clean map waits until the map has settled before fetching the
  // catalog and its city data.
  const storyCatalogDeepLink = (() => {
    const search = currentSearch();
    const params = new URLSearchParams(search);
    return (
      mapSeedNeedsCuratedCrawlLookup(search) ||
      params.has("band") ||
      params.has("landmark")
    );
  })();
  const cityStoryCatalog = useCityStoryCatalog(
    cityId,
    loaded || storyCatalogDeepLink,
  );
  const cityLandmarks = cityStoryCatalog.landmarks;
  const cityStoryBands = cityStoryCatalog.storyBands;
  const cityCuratedCrawls = cityStoryCatalog.curatedCrawls;
  // Pair settlement with its city. On a client-side city switch there is one
  // render before the loading effect clears old pins; this prevents that prior
  // city's index from producing a transient, dishonest search result.
  const [loadedCityId, setLoadedCityId] = useState<CityId | null>(
    restoredSession.loadedCityId,
  );
  const venueDataReady = loaded && loadedCityId === cityId;
  // Bumped by the canvas's pin Retry when the readiness ceiling named the pub
  // list. The index load is the owner's, so the way to try again is to re-run
  // the effect that owns it.
  const [venueIndexAttempt, setVenueIndexAttempt] = useState(0);
  // `loaded` settles either way on purpose - a core fetch that REFUSED still
  // owes the honest empty state rather than a permanent skeleton - so it cannot
  // answer whether the pub list arrived. This does, and it is the only signal
  // the pin-ceiling Retry may report an outcome from.
  const [venueIndexFailed, setVenueIndexFailed] = useState(false);
  const reloadVenueIndex = useCallback(() => {
    // The load effect's microtask already sets loaded=false and failed=false
    // together. Clearing failed here while loaded is still true makes one
    // frame look like a successful read, which resets spent and drops the toast.
    setVenueIndexAttempt((attempt) => attempt + 1);
  }, []);
  // Canvas handoff readiness waits for the active city's slim data, a paintable
  // pubs source, and its guarded visible frame. Canvas errors lift this state so fallback UI is not hidden.
  const [mapCanvasReady, setMapCanvasReady] = useState(false);
  const [liveMap, setLiveMap] = useState<SunChaserMap | null>(null);
  // Pin-reveal is the loading shell's exit: it fires when painted pubs are
  // tappable, not merely when the basemap or slim rows exist.
  const { pinsRevealed, resetPinReveal } = useMapPinsRevealed();
  // A recovery toast on the canvas owns the surface: the map keeps search plus
  // ONE toast, so the arrival card stands down while a failure is on screen.
  const [mapSoftRetryActive, setMapSoftRetryActive] = useState(false);
  // Canvas has committed to its user-facing error fallback (WebGL/tiles/etc.).
  // We drop the loading skeleton immediately in that case even if slim pins
  // are still in flight, so the fallback card isn't hidden behind chrome.
  const [mapCanvasErrored, setMapCanvasErrored] = useState(false);
  // The two failures the canvas cannot report, because neither leaves a canvas
  // to report them: its module never loaded, and it never answered at all.
  // lib/mapCanvasAvailability.ts owns what either one means and what it says.
  const [mapCanvasModuleFailed, setMapCanvasModuleFailed] = useState(false);
  // Stamped with the attempt it lapsed on rather than a bare flag: a retry
  // bumps the attempt and the derived answer goes false with it, so nothing has
  // to reset this from inside an effect body.
  const [mapCanvasCeilingLapsedAttempt, setMapCanvasCeilingLapsedAttempt] =
    useState<number | null>(null);
  // The attempt whose canvas has built MapLibre. Its own watchdogs answer from
  // there, so the shell's ceiling stops (lib/mapCanvasAvailability.ts).
  const [mapCanvasWatchingAttempt, setMapCanvasWatchingAttempt] =
    useState<number | null>(null);
  // A fresh component and boundary re-arm the readiness ceiling.
  const [mapCanvasAttempt, setMapCanvasAttempt] = useState(0);
  // Issue #35 - staged load. `slimPins` are Venue-shape pins built from the
  // compact index (or its IndexedDB mirror) before any detail request. They
  // carry kind, anchor provenance, and fast filter signals; detail-only fields
  // keep inert defaults until a selected venue hydrates (see lib/slimPins).
  const [slimPins, setSlimPins] = useState<Venue[]>(() =>
    mapResumeSeed ? slimVenuesToPins(mapResumeSeed.rows) : [],
  );
  const [mapResumeUpdating, setMapResumeUpdating] = useState(Boolean(mapResumeSeed));
  const [mapResumeViewport, setMapResumeViewport] =
    useState<MapViewportSnapshot | null>(historyCamera.initial ?? restoredSession.resumeViewport);
  const openingViewport = openingViewportFrom(mapResumeViewport, restoredMobileSession, namedAreaViewport);
  const fallbackOpeningMapView = useMemo(() => {
    return city.mapView;
  }, [city]);
  const locationFirstMapView = useMemo(() => {
    if (!mapOpeningNeedsResolution) return initialMapView;
    const view = !openingLocationResolved
      ? city.mapView
      : !grantedOpeningLocation
        ? fallbackOpeningMapView
        : resolveMapOpeningView(city.mapView, grantedOpeningLocation, LOCATION_FIRST_ZOOM);
    return { ...view, bearing: 0 };
  }, [
    fallbackOpeningMapView,
    grantedOpeningLocation,
    initialMapView,
    mapOpeningNeedsResolution,
    openingLocationResolved,
    city.mapView,
  ]);
  const {
    mapCameraTouched,
    mapCameraTouchedRef,
    openingLocationFocus,
    claimMapCamera,
  } = useMapOpeningCamera({
    shouldResolveOpeningLocation,
    openingLocationResolved,
    openingLocationCancelledRef,
    locationFirstMapView,
    cancelOpeningLocation,
  });
  const openingLoadViewport = useMemo(
    () => historyCamera.initial ?? mapResumeSeed?.viewport ?? restoredMobileSession?.viewport ?? locationFirstMapView,
    [historyCamera.initial, locationFirstMapView, mapResumeSeed, restoredMobileSession],
  );
  useEffect(() => {
    if (!mapResumeSeed) return;
    markPubmaxTiming("pubmax:first-pins");
    markPubmaxTiming("pubmax:slim-venues-ready");
  }, [mapResumeSeed]);
  const [detailById, setDetailById] = useState<Map<string, Venue>>(() => new Map());
  const [selectedVenueId, setSelectedVenueId] = useState<string>(
    restoredSession.selectedVenueId,
  );
  const [selectedVenueRequestToken, setSelectedVenueRequestToken] = useState(() =>
    restoredSession.selectedVenueId ? nextCameraRequestToken() : 0,
  );
  const [closeVenueRequestToken, setCloseVenueRequestToken] = useState(0);
  const [searchPickedVenueId, setSearchPickedVenueId] = useState(() =>
    seed.filters.query ? seed.selectedVenueId : "",
  );

  return {
    city, ukPlaceArrival, ukNationalBrowse, cameraReset, handleCameraResetChange, arrivalSearch, arrival,
    historyCamera, namedAreaArrival, mapOpeningNeedsResolution, initialMapView, mobileViewport,
    openingLocationCancelledRef, openingLocationCancelledBeforeResolution, railViewport, isLondon,
    mapDisplayName, searchParams, seed, restoredMobileSession, explicitArrivalIntent, mapResumeSeed,
    cameraOwnership, invalidatePrivateCamera, shouldResolveOpeningLocation, openingLocationPromptActive,
    openingLocationResolved, restoredSession, ukBaseRestore, setUkBaseRestore, mapResumeSeedConsumedRef,
    loaded, setLoaded, cityLandmarks, cityStoryBands, cityCuratedCrawls, loadedCityId, setLoadedCityId,
    venueDataReady, venueIndexAttempt, venueIndexFailed, setVenueIndexFailed, reloadVenueIndex,
    mapCanvasReady, setMapCanvasReady, liveMap, setLiveMap, pinsRevealed, resetPinReveal,
    mapSoftRetryActive, setMapSoftRetryActive, mapCanvasErrored, setMapCanvasErrored, mapCanvasModuleFailed,
    setMapCanvasModuleFailed, mapCanvasCeilingLapsedAttempt, setMapCanvasCeilingLapsedAttempt,
    mapCanvasWatchingAttempt, setMapCanvasWatchingAttempt, mapCanvasAttempt, setMapCanvasAttempt, slimPins,
    setSlimPins, mapResumeUpdating, setMapResumeUpdating, mapResumeViewport, setMapResumeViewport,
    openingViewport, locationFirstMapView, mapCameraTouched, mapCameraTouchedRef, openingLocationFocus,
    claimMapCamera, openingLoadViewport, detailById, setDetailById, selectedVenueId, setSelectedVenueId,
    selectedVenueRequestToken, setSelectedVenueRequestToken, closeVenueRequestToken,
    setCloseVenueRequestToken, searchPickedVenueId, setSearchPickedVenueId,
  };
}
