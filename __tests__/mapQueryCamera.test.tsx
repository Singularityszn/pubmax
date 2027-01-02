// @vitest-environment jsdom

import { act, createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Map as MapLibreMap, LngLatBounds } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMapCamera, useNearbyCameraFraming, useRouteCameraFraming } from "@/components/map/canvas/useMapCamera";
import { useMapPlanCoordinator, useMapPlanPresentation } from "@/components/map/pubmap/useMapPlanCoordinator";
import { EMPTY_MAP_SURFACE_STATE, useMapSurfaceNavigation } from "@/components/map/pubmap/useMapSurfaceNavigation";
import { useMapOpeningCamera } from "@/components/map/useMapOpeningCamera";
import { useCuratedWalkFraming } from "@/components/map/canvas/useCuratedWalkFraming";
import { useMapFocusPoint } from "@/components/map/canvas/useMapFocusPoint";
import { wireClickRouting } from "@/components/map/canvas/interactions";
import { PIN_MIN_ZOOM } from "@/components/map/canvas/buildScene";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { type MapCameraFocus } from "@/lib/mapCameraFocus";
import { requestMobileSheetDismiss } from "@/lib/mobileShell";
import type { Venue } from "@/lib/venues";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const pub = (id: string, longitude: number, latitude: number) =>
  ({ id, longitude, latitude }) as Venue;
const soho = [pub("soho-west", -0.139, 51.514), pub("soho-east", -0.129, 51.516)];
const surrounding = [...soho, pub("outside-query", -2.244, 53.483)];

let host: HTMLDivElement;
let root: Root;
let pendingFrame: FrameRequestCallback | undefined;
let camera: ReturnType<typeof useMapCamera>;
let mapViewport = { width: 1280, height: 900 };
const fitBounds = vi.fn();
const easeTo = vi.fn();
let reducedMotion = true;

beforeEach(() => {
  mapViewport = { width: 1280, height: 900 };
  reducedMotion = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    pendingFrame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false }),
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingFrame = undefined;
  fitBounds.mockReset();
  easeTo.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function mount(queryVenuesRef: { current: Venue[] }, route: Venue[] = [], gesture = { active: false, endedAt: null as number | null },
  routeLineRef: { current: GeoJSON.FeatureCollection } = { current: { type: "FeatureCollection", features: [] } },
  nearbyRequest = { current: 0 }, nearby = false,
  planRef?: { current: ReturnType<typeof useMapPlanCoordinator> | null },
  opening: { resolved: boolean; area: MapCameraFocus | null; walkPanelOpen?: boolean } = { resolved: false, area: null },
  readiness = { current: true }, canvasMounted = { current: true }, searchRecovery = { current: 0 }, selectedVenue: { current: string; requestToken?: number } = { current: "" },
  search = { current: "" }, planData: { venues: Venue[]; activePlanRoute: Venue[]; settledBuiltStopIds?: ReadonlySet<string> } = { venues: route, activePlanRoute: [] }) {
  function Canvas({ plan }: { plan: ReturnType<typeof useMapPlanCoordinator> }) {
    const presentation = useMapPlanPresentation({
      mode: plan.mode, builtIds: plan.builtIds, routeMapped: plan.routeMapped,
      settledBuiltStopIds: planData.settledBuiltStopIds,
      suggestedRoute: [], activePlanRoute: planData.activePlanRoute, venueById: new Map(planData.venues.map((venue) => [venue.id, venue])),
    });
    const currentRoute = planRef ? presentation.routeForMap : route;
    camera = useMapCamera({
      latestRequestToken: Math.max(planRef ? plan.routeRequestToken : 0, nearbyRequest.current,
        searchRecovery.current, opening.area?.token ?? 0, selectedVenue.current ? selectedVenue.requestToken ?? 0 : 0),
      mapRef: { current: {
        stop: vi.fn(), fitBounds, easeTo, getBearing: () => -8, getPitch: () => 0,
        getCenter: () => ({ lng: -0.13, lat: 51.51 }), getZoom: () => 12, cameraForBounds: () => null,
        getContainer: () => ({ clientWidth: mapViewport.width, clientHeight: mapViewport.height, querySelector: () => null,
          getBoundingClientRect: () => new DOMRect(0, 0, mapViewport.width, mapViewport.height) }),
      } as unknown as MapLibreMap },
      reducedRef: { current: reducedMotion },
      cityViewRef: { current: { center: [-0.13, 51.51], zoom: 12, pitch: 40, bearing: -8 } },
      cityBoundsRef: { current: [[-0.3, 51.4], [0.1, 51.7]] },
      routeRef: { current: currentRoute },
      routeLineRef,
      venuesRef: { current: surrounding },
      queryVenuesRef,
      gestureCameraRef: { current: gesture },
    });
    const location = useMapOpeningCamera({
      shouldResolveOpeningLocation: true,
      openingLocationResolved: opening.resolved,
      openingLocationCancelledRef: useRef(false),
      locationFirstMapView: { center: [-2.3216, 54.5232], zoom: 14 },
      cancelOpeningLocation: () => {},
    });
    useCuratedWalkFraming(Boolean(opening.walkPanelOpen), readiness.current, camera.fitRoute);
    useMapFocusPoint(readiness.current, opening.area ?? location.openingLocationFocus, useRef(null), camera.cinematic);
    useEffect(() => {
      if (readiness.current && searchRecovery.current) camera.fitQueryVenues("search-recovery", searchRecovery.current);
    });
    useNearbyCameraFraming({
      mapReady: readiness.current, userLocation: nearby ? { lat: 51.51, lng: -0.13 } : null,
      routeLength: currentRoute.length, venues: soho, fitNearby: camera.fitNearby,
      framingOwedRef: { current: false }, requestToken: nearbyRequest.current,
    });
    useRouteCameraFraming({
      mapReady: Boolean(planRef) && readiness.current, routeKey: currentRoute.map((venue) => venue.id).join(">"),
      selectedVenueId: selectedVenue.current, requestToken: plan.routeRequestToken,
      routePending: presentation.routePending, fitRoute: camera.fitRoute,
    });
    return null;
  }
  function Camera() {
    const plan = useMapPlanCoordinator({
      mode: "build", builtIds: route.map((venue) => venue.id), routeMapped: true,
      planningOpen: false, nightArea: null,
    }, search.current);
    if (planRef) planRef.current = plan;
    return canvasMounted.current ? createElement(Canvas, { plan }) : null;
  }
  act(() => root.render(createElement(Camera)));
  return () => act(() => root.render(createElement(Camera)));
}

function fitQuery() {
  act(() => {
    camera.fitQueryVenues();
    pendingFrame?.(performance.now());
    pendingFrame = undefined;
  });
}

const flush = () => {
  const callback = pendingFrame;
  pendingFrame = undefined;
  act(() => callback?.(performance.now()));
};

describe("walk panel overview framing", () => {
  function mountWalk(open = false) {
    mount({ current: soho }, soho, undefined, { current: {
      type: "FeatureCollection", features: [{ type: "Feature", properties: { source: "curated" },
        geometry: { type: "LineString", coordinates: soho.map((stop) => [stop.longitude, stop.latitude]) } }],
    } }, undefined, false, undefined, { resolved: false, area: null, walkPanelOpen: open });
  }
  function panel(rect: DOMRect) {
    const element = document.createElement("section");
    element.className = "mapDrawer left open";
    element.innerHTML = '<aside class="curatedWalkPanel"></aside>';
    document.body.append(element);
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
    return element;
  }
  function frame() {
    act(() => {
      camera.fitRoute("user");
      const callback = pendingFrame;
      pendingFrame = undefined;
      callback?.(performance.now());
    });
    return fitBounds.mock.calls.at(-1)?.[1];
  }
  it("reserves the final tablet sheet position when its entrance has not moved yet", () => {
    mapViewport = { width: 768, height: 1024 };
    mountWalk();
    const drawer = panel(new DOMRect(0, 1024, 768, 1024));
    drawer.classList.add("springDrawer", "sheet-half");
    drawer.dataset.springAxis = "vertical";
    vi.stubGlobal("DOMMatrixReadOnly", class { m42 = 1082; });
    try {
      expect(frame().padding.bottom).toBeGreaterThanOrEqual(653);
    } finally { drawer.remove(); }
  });
});

describe("the shipped near-me camera", () => {
  it.each([false, true])("frames the reader with one move, reduced motion: %s", (reduced) => {
    reducedMotion = reduced;
    mount({ current: soho });
    act(() => {
      camera.fitNearby({ lat: 51.51, lng: -0.13 }, surrounding, "user");
      pendingFrame?.(performance.now());
      pendingFrame = undefined;
    });
    expect(easeTo).toHaveBeenCalledOnce();
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({
      center: [-0.13, 51.51], offset: [0, 20], duration: reduced ? 0 : 700,
    }));
    expect(fitBounds).not.toHaveBeenCalled();
    expect(camera.cameraLanePending()).toBe(false);
    expect(pendingFrame).toBeUndefined();
  });
});

describe("query camera with contextual price pins", () => {
  const picks = [{ lng: -0.22, lat: 51.56 }, { lng: -0.21, lat: 51.57 }];
  const restore = () => {
    camera.fitRoute();
    camera.fitQueryVenues();
    camera.fitNearby({ lat: 51.51, lng: -0.13 }, soho);
    camera.cinematic({ bearing: 4 }, "arrival", "automatic");
  };

  describe.each([
    ["clusters", "zoom"],
    ["clusters-casing", "zoom"],
    ["cluster-count-badge", "zoom"],
    ["uk-base-overview", "zoom"],
    ["uk-base-overview-count", "leaves"],
  ] as const)("delayed %s %s response", (layer, wait) => {
    it.each([false, true])("preserves action order when the cluster click is newest: %s", async (clusterNewest) => {
      mount({ current: soho }, soho);
      let click: ((event: { point: { x: number; y: number } }) => void) | undefined;
      const { promise: zoomResponse, resolve: resolveZoom } = Promise.withResolvers<number>();
      const { promise: leavesResponse, resolve: resolveLeaves } = Promise.withResolvers<GeoJSON.Feature<GeoJSON.Point>[]>();
      const getClusterLeaves = vi.fn(() => leavesResponse);
      const source = { getClusterExpansionZoom: () => zoomResponse, getClusterLeaves, getClusterOptions: () => ({ clusterMaxZoom: 13 }) };
      wireClickRouting({
        on: (_event: string, handler: typeof click) => { click = handler; },
        getLayer: () => ({}),
        getSource: () => source,
        getZoom: () => PIN_MIN_ZOOM - 2,
        queryRenderedFeatures: () => [{
          layer: { id: layer }, properties: { cluster_id: 7 },
          geometry: { type: "Point", coordinates: [-0.2, 51.6] },
        }],
      } as unknown as MapLibreMap, {
        selectLandmark: vi.fn(), setHoveredVenue: vi.fn(), setActivePoi: vi.fn(),
        onVenueClickRef: { current: vi.fn() }, onUkBasePubClickRef: { current: vi.fn() },
        onRouteStopClickRef: { current: vi.fn() }, onTonightOpportunityClickRef: { current: vi.fn() },
        cityLandmarksRef: { current: [] }, tonightOpportunitiesRef: { current: [] }, cinematic: camera.cinematic,
      });
      if (clusterNewest) camera.fitRoute("user");
      click!({ point: { x: 10, y: 10 } });
      if (wait === "leaves") {
        await act(async () => { resolveZoom(PIN_MIN_ZOOM); });
        expect(getClusterLeaves).toHaveBeenCalledOnce();
      }
      if (!clusterNewest) camera.fitRoute("user");
      await act(async () => {
        resolveZoom(PIN_MIN_ZOOM - 1);
        resolveLeaves([{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [-0.21, 51.61] } }]);
      });
      flush();
      if (clusterNewest) {
        expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({
          center: wait === "leaves" ? [-0.21, 51.61] : [-0.2, 51.6],
          zoom: wait === "leaves" ? PIN_MIN_ZOOM : PIN_MIN_ZOOM - 1,
        }));
        expect(fitBounds).not.toHaveBeenCalled();
      } else {
        expect(fitBounds).toHaveBeenCalledOnce();
        expect((fitBounds.mock.calls[0]![0] as LngLatBounds).toArray())
          .toEqual([[-0.139, 51.514], [-0.129, 51.516]]);
        expect(easeTo).not.toHaveBeenCalled();
      }
    });
  });

  it("keeps pending and settled Pal picks ahead of automatic restorations and late Plan reads", () => {
    mount({ current: soho }, soho);
    camera.fitPalPicks(1, picks);
    restore();
    flush();
    expect(fitBounds).toHaveBeenCalledOnce();
    expect((fitBounds.mock.calls[0]![0] as LngLatBounds).toArray())
      .toEqual([[-0.22, 51.56], [-0.21, 51.57]]);
    restore();
    flush();
    expect(fitBounds).toHaveBeenCalledOnce();
    expect(easeTo).not.toHaveBeenCalled();
    camera.fitPalPicks(2, []);
    camera.fitRoute();
    flush();
    expect(fitBounds).toHaveBeenCalledTimes(2);
  });

  it("applies mounted opening location normally without Pal picks", () => {
    const opening = { resolved: false, area: null as MapCameraFocus | null };
    const rerender = mount({ current: soho }, [], undefined, undefined, undefined, false, undefined, opening);
    opening.resolved = true;
    rerender();
    flush();
    expect(easeTo).toHaveBeenCalledOnce();
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-2.3216, 54.5232] }));
  });

  it("glides to a new place and draws no glide to the place it already shows", () => {
    reducedMotion = false;
    mount({ current: soho }, []);
    camera.cinematic({ center: [-0.13, 51.51], zoom: 12, duration: 900 }, "opening-location", "automatic");
    flush();
    expect(easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ duration: 0 }));
    camera.cinematic({ center: [-0.13, 51.51], zoom: 14, duration: 900 }, "area", "user");
    flush();
    expect(easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 14, duration: 900 }));
  });

  it("preserves a route request made before the canvas mounts", () => {
    const planRef: { current: ReturnType<typeof useMapPlanCoordinator> | null } = { current: null };
    const readiness = { current: false };
    const canvasMounted = { current: false };
    const rerender = mount({ current: soho }, surrounding, undefined, undefined, undefined, false,
      planRef, undefined, readiness, canvasMounted);
    act(() => planRef.current!.mapRoute());
    canvasMounted.current = true;
    rerender();
    camera.fitPalPicks(1, picks);
    flush();
    readiness.current = true;
    rerender();
    flush();
    expect(fitBounds).toHaveBeenCalledTimes(2);
    expect((fitBounds.mock.calls.at(-1)![0] as LngLatBounds).toArray())
      .toEqual([[-2.244, 51.514], [-0.129, 53.483]]);
  });

  it("frames only the query matches while other pins remain in the map dataset", () => {
    mount({ current: soho });
    fitQuery();
    const bounds = fitBounds.mock.calls[0]?.[0] as LngLatBounds;
    expect(bounds.toArray()).toEqual([[-0.139, 51.514], [-0.129, 51.516]]);
  });
});

describe("closing a route stop", () => {
  it.each([
    ["home", false], ["home", true], ["direct dismiss", false], ["direct dismiss", true],
  ] as const)("recovers a cold mapped walk after %s and its remaining venue resolves, reader moved: %s", async (exit, moved) => {
    const fitRoute = vi.fn();
    const restoreCamera = vi.fn();
    const gesture = { current: { active: false, endedAt: null, movementSerial: 0 } };
    let navigation!: ReturnType<typeof useMapSurfaceNavigation>;
    let resolveVenues!: () => void;
    const selectedToken = nextCameraRequestToken();
    window.history.replaceState(null, "", "/map?mode=build&pubs=soho-west,soho-east&sel=soho-west");
    function Journey() {
      const [venues, setVenues] = useState(soho.slice(0, 1));
      const [selected, setSelected] = useState("soho-west");
      const [closeToken, setCloseToken] = useState(0);
      const presentation = useMapPlanPresentation({ mode: "build", builtIds: soho.map(pub => pub.id),
        routeMapped: true, suggestedRoute: [], activePlanRoute: [],
        venueById: new Map(venues.map(pub => [pub.id, pub])) });
      resolveVenues = () => setVenues(soho);
      navigation = useMapSurfaceNavigation({
        arrivalSearch: window.location.search, surfaceId: selected ? "venue" : "none", surfaceTitle: "Stop",
        surfaceState: { ...EMPTY_MAP_SURFACE_STATE, venueId: selected }, selectionHint: "",
        mappedRouteActive: presentation.routeForMap.length > 0,
        mappedRoutePending: presentation.routePending,
        selectedVenueRequestToken: selectedToken, onVenueClose: setCloseToken,
        onRestore: entry => setSelected(entry?.id === "venue" ? entry.state?.venueId ?? "" : ""),
        onReturnToMap: restoreCamera, onHome: () => setSelected(""), onSurfaceClose: () => {},
      });
      useRouteCameraFraming({ mapReady: true, routeKey: presentation.routeForMap.map(pub => pub.id).join(">"),
        routePending: presentation.routePending, selectedVenueId: selected, closeRequestToken: closeToken,
        gestureCameraRef: gesture, fitRoute });
      return null;
    }
    await act(async () => root.render(createElement(Journey)));
    if (moved) gesture.current.movementSerial += 1;
    await act(async () => {
      const landed = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
      if (exit === "direct dismiss") requestMobileSheetDismiss(() => {});
      else navigation.home();
      await landed;
    });
    expect(fitRoute).not.toHaveBeenCalled();
    act(() => resolveVenues());
    expect(restoreCamera).not.toHaveBeenCalled();
    if (moved) expect(fitRoute).not.toHaveBeenCalled();
    else expect(fitRoute).toHaveBeenCalledExactlyOnceWith("user", selectedToken);
  });

  it.each(["nearby", "search", "area"] as const)("keeps a newer queued %s camera move when the venue closes", async (action) => {
    const selectedToken = nextCameraRequestToken();
    let request = 0;
    let navigation!: ReturnType<typeof useMapSurfaceNavigation>;
    const refs = {
      mapRef: { current: { stop: vi.fn(), fitBounds, easeTo, getBearing: () => -8, getPitch: () => 0,
        getCenter: () => ({ lng: -0.13, lat: 51.51 }), getZoom: () => 12,
        getContainer: () => ({ clientWidth: 1280, clientHeight: 900,
          getBoundingClientRect: () => ({ top: 0, width: 1280, height: 900 }) }),
      } as unknown as MapLibreMap },
      reducedRef: { current: true }, cityViewRef: { current: {
        center: [-0.13, 51.51] as [number, number], zoom: 12, pitch: 40, bearing: -8 } },
      cityBoundsRef: { current: [[-0.3, 51.4], [0.1, 51.7]] as [[number, number], [number, number]] },
      routeRef: { current: soho }, routeLineRef: { current: { type: "FeatureCollection", features: [] } as GeoJSON.FeatureCollection },
      venuesRef: { current: soho }, queryVenuesRef: { current: soho.slice(0, 1) },
      gestureCameraRef: { current: { active: false, endedAt: null, movementSerial: 0 } },
    };
    window.history.replaceState(null, "", "/map");
    function Journey() {
      const [selected, setSelected] = useState("stop");
      const [closeToken, setCloseToken] = useState(0);
      navigation = useMapSurfaceNavigation({
        arrivalSearch: "", surfaceId: "none", surfaceTitle: "",
        surfaceState: EMPTY_MAP_SURFACE_STATE, selectionHint: "", mappedRouteActive: true,
        selectedVenueRequestToken: selectedToken, onVenueClose: setCloseToken,
        onHome: () => setSelected(""), onSurfaceClose: () => {},
        onRestore: (entry) => setSelected(entry?.id === "venue" ? "stop" : ""),
      });
      camera = useMapCamera({ ...refs, latestRequestToken: Math.max(selectedToken, request, closeToken) });
      useRouteCameraFraming({ mapReady: true, routeKey: "a>b", selectedVenueId: selected,
        closeRequestToken: closeToken, gestureCameraRef: refs.gestureCameraRef, fitRoute: camera.fitRoute });
      return null;
    }
    act(() => root.render(createElement(Journey)));
    act(() => navigation.open({ id: "venue", title: "Stop",
      state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "stop" } }));
    request = nextCameraRequestToken();
    act(() => root.render(createElement(Journey)));
    act(() => {
      if (action === "nearby") camera.fitNearby({ lat: 51.52, lng: -0.12 }, soho, "user", request);
      else if (action === "search") camera.fitQueryVenues("search-recovery", request);
      else camera.cinematic({ center: [-0.12, 51.52], zoom: 14 }, "area", "user", request);
    });
    await act(async () => {
      const landed = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
      navigation.home();
      await landed;
    });
    act(() => { pendingFrame?.(performance.now()); pendingFrame = undefined; });
    if (action === "search") {
      expect(fitBounds).toHaveBeenCalledOnce();
      expect((fitBounds.mock.calls[0]![0] as LngLatBounds).toArray())
        .toEqual([[-0.139, 51.514], [-0.139, 51.514]]);
    } else {
      expect(fitBounds).not.toHaveBeenCalled();
      expect(easeTo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ center: [-0.12, 51.52] }));
    }
  });

  // The close contract preserves reader movement across separate React commits.
  // An automatic fit after the late signal would overwrite that movement.
  it.each([false, true])("preserves movement when selection clears before the close signal: %s", (moved) => {
    const fitRoute = vi.fn();
    const gesture = { current: { active: false, endedAt: null, movementSerial: 0 } };
    let selected = "stop";
    let closeToken = 0;
    function Camera() {
      useRouteCameraFraming({ mapReady: true, routeKey: "a>b", selectedVenueId: selected,
        closeRequestToken: closeToken, gestureCameraRef: gesture, fitRoute });
      return null;
    }
    act(() => root.render(createElement(Camera)));
    fitRoute.mockClear();
    if (moved) gesture.current.movementSerial += 1;
    selected = "";
    act(() => root.render(createElement(Camera)));
    expect(fitRoute).not.toHaveBeenCalled();
    closeToken = nextCameraRequestToken();
    act(() => root.render(createElement(Camera)));
    if (moved) expect(fitRoute).not.toHaveBeenCalled();
    else expect(fitRoute).toHaveBeenCalledExactlyOnceWith("user", closeToken);
  });
});
