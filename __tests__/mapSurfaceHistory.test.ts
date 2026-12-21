// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MAP_SURFACE_HISTORY_KEY,
  mapSurfaceOpenTransition,
  readEntriesAboveRoot,
  readMapSurfaceHistory,
  stampMapSurfaceHistory,
} from "@/lib/mapSurfaceHistory";
import { backSurface, openSurface, type SurfaceEntry, type SurfaceStack } from "@/lib/surfaceStack";
import { buildMapSeed } from "@/lib/pubMap";
import { requestMobileSheetDismiss } from "@/lib/mobileShell";
import { createMapCameraOwnership } from "@/lib/mapCameraProvenance";
import { shouldOpenPlanningInitially } from "@/lib/mapArrival";
import { mergeCrawlUrlSearch } from "@/components/map/useCrawlUrl";
import {
  EMPTY_MAP_SURFACE_STATE,
  useMapSurfaceNavigation,
  useMapSurfaceState,
  type MapSurfaceState,
} from "@/components/map/pubmap/useMapSurfaceNavigation";

type Held = { venueId: string; tab: string };

const planner = {
  id: "planner",
  title: "Plan a pub crawl",
  state: { venueId: "", tab: "route" },
};
const venue = {
  id: "venue",
  title: "The French House",
  state: { venueId: "venue-french-house", tab: "pints" },
};

describe("Map surface history snapshot", () => {
  it("stamps full trail and venue sentinel under one owner state", () => {
    const stack: SurfaceStack<Held> = [planner, venue];

    expect(
      stampMapSurfaceHistory(
        { __NA: true, pubmaxSurfaceDepth: 2 },
        stack,
        "venue-french-house",
      ),
    ).toEqual({
      __NA: true,
      [MAP_SURFACE_HISTORY_KEY]: {
        version: 1,
        stack,
        aboveRoot: 2,
      },
      pubmaxSelection: 1,
      venueId: "venue-french-house",
    });
  });

  it("clears a stale venue sentinel when planner or Map owns entry", () => {
    const state = stampMapSurfaceHistory(
      {
        __NA: true,
        pubmaxSelection: 1,
        venueId: "stale-venue",
      },
      [planner],
      "",
    );

    expect(state).toEqual({
      __NA: true,
      [MAP_SURFACE_HISTORY_KEY]: {
        version: 1,
        stack: [planner],
        aboveRoot: 1,
      },
    });
  });

  it("reads valid owner snapshots and rejects malformed external state", () => {
    const valid = {
      [MAP_SURFACE_HISTORY_KEY]: {
        version: 1,
        stack: [planner, venue],
      },
    };

    expect(readMapSurfaceHistory<Held>(valid)).toEqual([planner, venue]);
    expect(readMapSurfaceHistory(null)).toBeNull();
    expect(
      readMapSurfaceHistory({
        [MAP_SURFACE_HISTORY_KEY]: {
          version: 1,
          stack: [{ id: 4, title: "broken" }],
        },
      }),
    ).toBeNull();
    expect(
      readMapSurfaceHistory({
        [MAP_SURFACE_HISTORY_KEY]: {
          version: 2,
          stack: [],
        },
      }),
    ).toBeNull();
  });
});

describe("Map surface URL ownership", () => {
  it("preserves landed selection against a stale crawl-state write", () => {
    expect(
      mergeCrawlUrlSearch(
        "q=The+French+House",
        "?q=The+French+House&sel=venue-french-house",
      ),
    ).toBe("q=The+French+House&sel=venue-french-house");
  });
});

describe("Map surface open decision", () => {
  it("pushes a surface not yet in trail", () => {
    expect(mapSurfaceOpenTransition([planner], venue)).toEqual({
      kind: "push",
      stack: [planner, venue],
    });
  });

  it("replaces current venue without adding Back depth", () => {
    const nextVenue = {
      ...venue,
      title: "The Harp",
      state: { venueId: "venue-harp", tab: "overview" },
    };

    expect(mapSurfaceOpenTransition([planner, venue], nextVenue)).toEqual({
      kind: "replace",
      stack: [planner, nextVenue],
    });
  });

  it("keeps the landmark story as the parent of a pub opened out of it", () => {
    // verify-preview-4, J02: Back from The White Lion, opened from the Covent
    // Garden story, landed on a bare map. The story is a trail surface now.
    const story = {
      id: "landmark",
      title: "Covent Garden",
      state: { venueId: "", tab: "", landmarkId: "covent-garden" },
    };
    expect(mapSurfaceOpenTransition([story], venue)).toEqual({
      kind: "push",
      stack: [story, venue],
    });
  });

  it("writes a fresh entry when reopening a known parent", () => {
    expect(mapSurfaceOpenTransition([planner, venue], planner)).toEqual({
      kind: "push",
      stack: [venue, planner],
    });
  });
});

describe("characterisation: map surface open, back, home and reorder", () => {
  let root: Root;
  let container: HTMLDivElement;
  let navigation: ReturnType<typeof useMapSurfaceNavigation>;
  const onRestore = vi.fn();
  const onReturnToMap = vi.fn();
  const onVenueClose = vi.fn();
  const onHome = vi.fn();

  let assembledState: MapSurfaceState;
  const viewport = { center: [-0.134, 51.511] as [number, number], zoom: 14, pitch: 38, bearing: -8 };

  let readerMove: ((event: { originalEvent?: unknown }) => void) | null = null;
  const mapContainer = document.createElement("div");
  const listMap = {
    getCanvasContainer: () => mapContainer, getPadding: () => ({ top: 112, bottom: 296 }),
    on: (_type: "movestart", listener: (event: { originalEvent?: unknown }) => void) => { readerMove = listener; },
    off: () => { readerMove = null; },
  };

  function Harness({ selectionHint = "", cameraOwnership, mappedRouteActive = false, splitList = false }: {
    selectionHint?: string;
    cameraOwnership?: ReturnType<typeof createMapCameraOwnership>;
    mappedRouteActive?: boolean;
    splitList?: boolean;
  }) {
    const [defaultCameraOwnership] = useState(() => createMapCameraOwnership());
    assembledState = useMapSurfaceState({
      venueTab: "", venueId: "", areaTarget: null, layersTab: "", landmarkId: "", pricePicker: false,
      cameraOwnership: cameraOwnership ?? defaultCameraOwnership, viewport,
    });
    navigation = useMapSurfaceNavigation({
      arrivalSearch: "",
      surfaceId: "none",
      surfaceTitle: "",
      surfaceState: EMPTY_MAP_SURFACE_STATE,
      selectionHint,
      onRestore,
      onReturnToMap,
      listViewport: viewport,
      listMap,
      splitList,
      mappedRouteActive,
      onVenueClose,
      onHome,
      onSurfaceClose: () => {},
    });
    return null;
  }

  function openSurfaces(...entries: SurfaceEntry<Held>[]) {
    act(() => {
      for (const entry of entries) {
        navigation.open({
          ...entry,
          state: {
            ...EMPTY_MAP_SURFACE_STATE,
            venueId: entry.state?.venueId ?? "",
            venueTab: entry.state?.tab ?? "",
          },
        });
      }
    });
  }

  function trail() {
    return readMapSurfaceHistory<MapSurfaceState>(window.history.state);
  }

  async function traverse(action: () => void) {
    await act(async () => {
      const landed = new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
      });
      action();
      await landed;
    });
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    onRestore.mockClear();
    onReturnToMap.mockClear();
    onVenueClose.mockClear();
    onHome.mockClear();
    window.history.replaceState(null, "", "/map");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root.render(createElement(Harness)); });
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { label: "a venue", entries: [venue] },
    { label: "a planner's venue", entries: [planner, venue] },
    { label: "a venue's planner", entries: [venue, planner] },
    { label: "a planner", entries: [planner] },
    { label: "a reordered trail", entries: [planner, venue, planner] },
    { label: "a completed area choice", entries: [{ id: "choose-area", title: "Choose area" }] },
  ])("leaves one map entry behind a primary tab after $label", async ({ entries }) => {
    await act(async () => root.render(createElement(Harness, { mappedRouteActive: true })));
    window.history.replaceState(null, "", "/about");
    window.history.pushState(stampMapSurfaceHistory(null, [], ""), "", "/map");
    openSurfaces(...entries);
    if (entries[0]?.id === "choose-area") act(() => navigation.complete("choose-area"));
    const navigate = vi.fn(() => window.history.pushState(null, "", "/plan"));
    await traverse(() => {
      expect(requestMobileSheetDismiss(navigate)).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
    });
    expect(navigate).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe("/plan");
    expect(onHome).toHaveBeenCalledOnce();
    expect(navigation.holdsSurface("venue")).toBe(false);
    expect(navigation.holdsSurface("planner")).toBe(false);
    expect(onVenueClose).toHaveBeenCalledTimes(entries.some(entry => entry.id === "venue") ? 1 : 0);
    await traverse(() => window.history.back());
    expect(window.location.pathname).toBe("/map");
    expect(trail()).toEqual([]);
    expect(window.location.search).toBe("");
    await traverse(() => window.history.back());
    expect(window.location.pathname).toBe("/about");
    await traverse(() => window.history.forward());
    expect(window.location.pathname).toBe("/map");
    expect(trail()).toEqual([]);
    await traverse(() => window.history.forward());
    expect(window.location.pathname).toBe("/plan");
  });

  it("lets a primary tab navigate normally from the map root", () => {
    const navigate = vi.fn();
    const go = vi.spyOn(window.history, "go");
    expect(requestMobileSheetDismiss(navigate)).toBe(false);
    expect(go).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("lets a primary tab navigate normally without a map owner", async () => {
    await act(async () => root.unmount());
    root = createRoot(container);
    const navigate = vi.fn();
    expect(requestMobileSheetDismiss(navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("uses the latest primary tab while the return to Map is pending", async () => {
    openSurfaces(venue);
    const go = vi.spyOn(window.history, "go");
    const first = vi.fn();
    const latest = vi.fn(() => window.history.pushState(null, "", "/social"));
    await traverse(() => {
      expect(requestMobileSheetDismiss(first)).toBe(true);
      expect(requestMobileSheetDismiss(latest)).toBe(true);
    });
    expect(go).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe("/social");
  });

  it("discards a pending primary tab when traversal lands outside the map", () => {
    openSurfaces(venue);
    vi.spyOn(window.history, "go").mockImplementation(() => {});
    const navigate = vi.fn();
    act(() => { expect(requestMobileSheetDismiss(navigate)).toBe(true); });
    act(() => {
      window.history.replaceState(null, "", "/about");
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    act(() => {
      const state = stampMapSurfaceHistory(null, [], "");
      window.history.replaceState(state, "", "/map");
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/map");
  });

  it("discards a pending primary tab after an interrupted traversal lands on a parent", () => {
    openSurfaces(planner, venue);
    vi.spyOn(window.history, "go").mockImplementation(() => {});
    const navigate = vi.fn();
    act(() => { expect(requestMobileSheetDismiss(navigate)).toBe(true); });
    for (const stack of [[planner], []]) {
      act(() => {
        const state = stampMapSurfaceHistory(null, stack, "");
        window.history.replaceState(state, "", "/map");
        window.dispatchEvent(new PopStateEvent("popstate", { state }));
      });
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(trail()).toEqual([]);
  });

  it("completes an area choice before opening a pub, so Back returns to the map", async () => {
    openSurfaces({ id: "choose-area", title: "Choose area" });
    act(() => navigation.complete("choose-area"));
    expect(trail()).toEqual([]);
    openSurfaces(venue);
    await traverse(() => navigation.back());
    expect(trail()).toEqual([]);
    expect(onRestore).toHaveBeenLastCalledWith(null);
    await traverse(() => window.history.forward());
    expect(trail()?.map((entry) => entry.id)).toEqual(["venue"]);
  });

  it("retires a parent pub when an area choice replaces every visible sheet", async () => {
    openSurfaces(venue, { id: "choose-area", title: "Choose area" });
    act(() => navigation.complete("choose-area"));
    expect(trail()).toEqual([]);
    expect(new URLSearchParams(window.location.search).has("sel")).toBe(false);
    openSurfaces({ ...venue, state: { venueId: "venue-harp", tab: "overview" } });
    await traverse(() => navigation.back());
    expect(trail()).toEqual([]);
    expect(onRestore).toHaveBeenLastCalledWith(null);
  });

  it("counts a new sheet from the prior stack when router state loses navigation metadata", () => {
    window.history.replaceState({}, "", window.location.href);
    openSurfaces(venue);
    expect(readEntriesAboveRoot(window.history.state)).toBe(1);
  });

  it.each(["back", "browser back", "home"])("requests walk recovery once when %s closes a venue to the map", async (exit) => {
    await act(async () => root.render(createElement(Harness, { mappedRouteActive: true })));
    openSurfaces(venue);
    expect(onVenueClose).not.toHaveBeenCalled();

    await traverse(() => {
      if (exit === "browser back") window.history.back();
      else if (exit === "home") navigation.home();
      else navigation.back();
    });

    expect(onRestore).toHaveBeenLastCalledWith(null);
    expect(onVenueClose).toHaveBeenCalledTimes(1);
    await traverse(() => window.history.forward());
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "venue" }));
    expect(onVenueClose).toHaveBeenCalledTimes(1);
  });

  it("restores the list view after inspecting a pub without persisting the camera", async () => {
    openSurfaces({ id: "venue-list", title: "List view" }, venue);
    expect(JSON.stringify(window.history.state)).not.toContain(String(viewport.center[0]));
    await traverse(() => navigation.back());
    expect(onReturnToMap).toHaveBeenCalledWith({ ...viewport, padded: true }, false);
    await traverse(() => navigation.back());
    expect(onReturnToMap).toHaveBeenCalledOnce();
  });

  it.each(["back", "home"])("returns a desktop list's camera after its pub closes by %s", async (exit) => {
    await act(async () => root.render(createElement(Harness, { splitList: true })));
    act(() => navigation.openingFromListRow(venue.state.venueId));
    openSurfaces(venue);
    expect(JSON.stringify(window.history.state)).not.toContain(String(viewport.center[0]));
    // The app's own flight to the pub is not a reader move.
    act(() => readerMove?.({}));
    await traverse(() => exit === "home" ? navigation.home() : navigation.back());
    expect(onReturnToMap).toHaveBeenCalledExactlyOnceWith({ ...viewport, padded: true }, false);
  });

  const otherVenue = { ...venue, state: { venueId: "venue-the-enterprise", tab: "pints" } };
  const openFromList = (splitList: boolean) => {
    act(() => navigation.openingFromListRow(venue.state.venueId));
    if (splitList) openSurfaces(venue);
    else openSurfaces({ id: "venue-list", title: "List view" }, venue);
  };

  it.each((["drag", "wheel", "pinch", "other pub"] as const).flatMap((change) => [false, true].map((split) => [split, change] as const)))("keeps the camera the reader chose while the pub was open, desktop list %s, %s", async (splitList, change) => {
    await act(async () => root.render(createElement(Harness, { splitList })));
    openFromList(splitList);
    act(() => readerMove?.({}));
    if (change === "drag") act(() => readerMove?.({ originalEvent: new MouseEvent("mousedown") }));
    // While the pub renders, MapLibre's wheel zoom starts about 400 ms late with no originalEvent.
    if (change === "wheel") mapContainer.dispatchEvent(new WheelEvent("wheel"));
    if (change === "pinch") mapContainer.dispatchEvent(Object.assign(new Event("touchstart"), { touches: [{}, {}] }));
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 400);
    act(() => readerMove?.({}));
    if (change === "other pub") openSurfaces(otherVenue);
    await traverse(() => navigation.back());
    expect(onReturnToMap).not.toHaveBeenCalled();
  });

  it.each(["another list row", "a tab change", "a one-finger touch"])("returns a desktop list's camera after %s", async (change) => {
    await act(async () => root.render(createElement(Harness, { splitList: true })));
    openFromList(true);
    if (change === "another list row") act(() => navigation.openingFromListRow(otherVenue.state.venueId));
    if (change === "a one-finger touch") mapContainer.dispatchEvent(Object.assign(new Event("touchstart"), { touches: [{}] }));
    else openSurfaces(change === "a tab change" ? { ...venue, state: { ...venue.state, tab: "story" } } : otherVenue);
    await traverse(() => navigation.back());
    expect(onReturnToMap).toHaveBeenCalledExactlyOnceWith({ ...viewport, padded: true }, false);
  });

  it("spends a list row's mark on the one pub it opened", async () => {
    await act(async () => root.render(createElement(Harness, { splitList: true })));
    openFromList(true);
    await traverse(() => navigation.back());
    openSurfaces(venue);
    await traverse(() => navigation.back());
    expect(onReturnToMap).toHaveBeenCalledOnce();
  });

  it.each(["", "venue-other-pub"])("keeps the camera of a pub that no desktop list row opened (row mark %j)", async (marked) => {
    await act(async () => root.render(createElement(Harness, { splitList: true })));
    if (marked) act(() => navigation.openingFromListRow(marked));
    openSurfaces(venue);
    await traverse(() => navigation.back());
    expect(onReturnToMap).not.toHaveBeenCalled();
  });

  it.each(["planner", "venue-list", "landmark", "layers", "choose-area"])("requests walk recovery when a venue returns to %s", async (parent) => {
    await act(async () => root.render(createElement(Harness, { mappedRouteActive: true })));
    openSurfaces({ id: parent, title: "Parent" }, venue);
    await traverse(() => navigation.back());
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: parent }));
    expect(onReturnToMap).not.toHaveBeenCalled();
    expect(onVenueClose).toHaveBeenCalledTimes(1);
    await traverse(() => navigation.back());
    expect(onRestore).toHaveBeenLastCalledWith(null);
    expect(onVenueClose).toHaveBeenCalledTimes(1);
  });

  it.each(["back", "home"])("does not request walk recovery without a walk after %s", async (exit) => {
    openSurfaces(venue);
    await traverse(() => exit === "home" ? navigation.home() : navigation.back());
    expect(onVenueClose).not.toHaveBeenCalled();
  });

  it("does not close a venue while another surface covers it", async () => {
    await act(async () => root.render(createElement(Harness, { mappedRouteActive: true })));
    openSurfaces(venue, { id: "layers", title: "Layers" });
    expect(onVenueClose).not.toHaveBeenCalled();
    await traverse(() => navigation.back());
    expect(onVenueClose).not.toHaveBeenCalled();
    await traverse(() => navigation.back());
    expect(onVenueClose).toHaveBeenCalledOnce();
  });

  it.each(["back", "home"])("does not restore an older area over a mapped walk after %s", async (exit) => {
    act(() => navigation.open({
      ...planner,
      state: { ...EMPTY_MAP_SURFACE_STATE, returnCamera: { center: viewport.center, zoom: viewport.zoom } },
    }));
    await act(async () => root.render(createElement(Harness, { mappedRouteActive: true })));
    openSurfaces(venue);

    await traverse(() => {
      if (exit === "home") navigation.home();
      else navigation.back();
    });
    if (exit === "back") await traverse(() => navigation.back());

    expect(onRestore).toHaveBeenLastCalledWith(null);
    expect(onReturnToMap).not.toHaveBeenCalled();
    expect(onVenueClose).toHaveBeenCalledTimes(1);

    await act(async () => root.render(createElement(Harness, { mappedRouteActive: false })));
    await traverse(() => window.history.go(2));
    await traverse(() => navigation.home());
    expect(onReturnToMap).toHaveBeenLastCalledWith({ center: viewport.center, zoom: viewport.zoom });
  });

  it("restores the outgoing journey camera after traversing an earlier area", async () => {
    const camden = { center: [-0.14, 51.54] as [number, number], zoom: 14 };
    const soho = { center: [-0.13, 51.51] as [number, number], zoom: 15 };
    act(() => navigation.open({ ...venue, state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "camden-pub", returnCamera: camden } }));
    openSurfaces({ id: "choose-area", title: "Choose area" });
    act(() => navigation.complete("choose-area"));
    act(() => navigation.open({ ...venue, state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "soho-pub", returnCamera: soho } }));
    await traverse(() => navigation.back());
    await traverse(() => window.history.back());
    await traverse(() => navigation.back());
    expect(onReturnToMap).toHaveBeenLastCalledWith(camden);
  });

  it.each([false, true])("returns the held public camera only when location was not exposed: %s", async (privateLocation) => {
    const cameraOwnership = createMapCameraOwnership();
    cameraOwnership.beginPublicPlace(viewport.center, viewport.zoom);
    cameraOwnership.settle(viewport);
    if (privateLocation) cameraOwnership.exposeLocation();
    await act(async () => root.render(createElement(Harness, { cameraOwnership })));
    act(() => navigation.open({
      id: "venue", title: "A pub", state: { ...assembledState, venueId: "venue-alma" },
    }));
    const returnCamera = { center: viewport.center, zoom: viewport.zoom };
    expect(trail()?.at(-1)?.state?.returnCamera).toEqual(privateLocation ? null : returnCamera);
    await traverse(() => navigation.back());
    expect(onRestore).toHaveBeenLastCalledWith(null);
    if (privateLocation) expect(onReturnToMap).not.toHaveBeenCalled();
    else {
      expect(onReturnToMap).toHaveBeenLastCalledWith(returnCamera);
      expect(onReturnToMap.mock.invocationCallOrder.at(-1)).toBeGreaterThan(onRestore.mock.invocationCallOrder.at(-1)!);
    }
  });

  it("today: open pushes one entry per new surface and replaces a reopened top", () => {
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    openSurfaces(planner, venue, { ...venue, state: { venueId: "venue-harp", tab: "overview" } });
    expect(push).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(trail()?.map((entry) => entry.id)).toEqual(["planner", "venue"]);
    expect(trail()?.at(-1)?.state?.venueId).toBe("venue-harp");
    expect(readEntriesAboveRoot(window.history.state)).toBe(2);
  });

  it("keeps the paired pint through URL sync and restores the café with Back", async () => {
    window.history.replaceState(window.history.state, "", "/map?drink=coffee");
    openSurfaces({ id: "venue", title: "Holy Shot", state: { venueId: "cafe", tab: "overview" } });
    act(() => navigation.open({
      id: "venue", title: "Pub detail",
      state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "pub", pairedPint: true },
    }));
    const live = window.location.search;
    const synced = new URLSearchParams(mergeCrawlUrlSearch("drink=coffee&sel=pub", live));
    expect(synced.get("pairedPint")).toBe("pub");
    expect(navigation.pairedPintVenueId).toBe("pub");
    expect(mergeCrawlUrlSearch("drink=coffee&sel=other", live)).toBe("drink=coffee&sel=other");
    expect(mergeCrawlUrlSearch("drink=wine&sel=pub", live)).toBe("drink=wine&sel=pub");
    expect(readEntriesAboveRoot(window.history.state)).toBe(2);
    expect(navigation.backLabel).toBe("Back to Holy Shot");
    expect(trail()?.map((entry) => entry.state?.venueId)).toEqual(["cafe", "pub"]);
    await traverse(() => navigation.back());
    expect(trail()?.at(-1)?.state?.venueId).toBe("cafe");
    expect(navigation.backLabel).toBeNull();
    expect(navigation.pairedPintVenueId).toBe("");
    expect(window.location.search).toBe("?drink=coffee&sel=cafe");
    await traverse(() => window.history.forward());
    expect(navigation.backLabel).toBe("Back to Holy Shot");
    expect(navigation.pairedPintVenueId).toBe("pub");
  });

  it("today: Back restores the planner after opening a venue", async () => {
    openSurfaces(planner, venue);
    await traverse(() => navigation.back());
    expect(trail()?.map((entry) => entry.id)).toEqual(["planner"]);
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "planner" }));
  });

  it.each(["", "53.4808,-2.2426"])("keeps a pub's at= hint on Back from Plan with outgoing hint %j", async (selectionHint) => {
    await act(async () => root.render(createElement(Harness, { selectionHint: "51.5003,-0.2218" })));
    openSurfaces(venue);
    const venueUrl = window.location.href;
    await act(async () => root.render(createElement(Harness, { selectionHint })));
    openSurfaces(planner);

    await traverse(() => navigation.back());

    expect(window.location.href).toBe(venueUrl);
    expect(new URLSearchParams(window.location.search).get("at")).toBe("51.5003,-0.2218");
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "venue" }));
  });

  it("keeps a pub's at= hint on Forward from Plan", async () => {
    openSurfaces(planner);
    await act(async () => root.render(createElement(Harness, { selectionHint: "53.4808,-2.2426" })));
    openSurfaces(venue);
    const venueUrl = window.location.href;
    await traverse(() => navigation.back());
    await act(async () => root.render(createElement(Harness, { selectionHint: "51.5003,-0.2218" })));

    await traverse(() => window.history.forward());

    expect(window.location.href).toBe(venueUrl);
    expect(new URLSearchParams(window.location.search).get("at")).toBe("53.4808,-2.2426");
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "venue" }));
  });

  it("today: reorder pushes a browser entry, so stack depth 2 sits on 3 entries above root (R3)", () => {
    const push = vi.spyOn(window.history, "pushState");
    openSurfaces(planner, venue, planner);
    expect(push).toHaveBeenCalledTimes(3);
    expect(trail()?.map((entry) => entry.id)).toEqual(["venue", "planner"]);
    expect(readEntriesAboveRoot(window.history.state)).toBe(3);
    expect(openSurface([planner, venue], planner)).toEqual([planner]);
  });

  it.each([
    { label: "ordinary opens", entries: [planner, venue] },
    { label: "a reorder", entries: [planner, venue, planner] },
  ])("today: Home returns to the map root after $label", async ({ entries }) => {
    openSurfaces(...entries);
    await traverse(() => navigation.home());
    expect(trail()).toEqual([]);
    expect(readEntriesAboveRoot(window.history.state)).toBe(0);
    expect(window.location.pathname + window.location.search).toBe("/map");
    expect(onHome).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenLastCalledWith(null);
    expect(navigation.holdsSurface("planner")).toBe(false);
    expect(navigation.holdsSurface("venue")).toBe(false);
  });

  it("today: Back after a reorder restores the pre-reorder trail, not backSurface (R3)", async () => {
    openSurfaces(planner, venue, planner);
    await traverse(() => navigation.back());
    expect(trail()?.map((entry) => entry.id)).toEqual(["planner", "venue"]);
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "venue" }));
    expect(readEntriesAboveRoot(window.history.state)).toBe(2);
    expect(backSurface([venue, planner])).toEqual([venue]);
  });
});

describe("the planner deep link (plan=1) lives only on an entry that shows the planner", () => {
  let root: Root;
  let container: HTMLDivElement;
  let navigation: ReturnType<typeof useMapSurfaceNavigation>;
  const arrival = "/map?mode=build&plan=1&style=heritage&max=6";
  const plannerState = { ...EMPTY_MAP_SURFACE_STATE };

  function Harness() {
    const [search] = useState(() => window.location.search);
    const [seed] = useState(() => buildMapSeed(search));
    const surfaceId = seed.selectedVenueId ? "venue"
      : shouldOpenPlanningInitially(seed.mode, search) ? "planner"
        : seed.landmarkId ? "landmark" : "none";
    const [state] = useState(() => ({ ...plannerState, venueId: seed.selectedVenueId, landmarkId: seed.landmarkId ?? "" }));
    navigation = useMapSurfaceNavigation({
      arrivalSearch: search,
      surfaceId,
      surfaceTitle: surfaceId,
      surfaceState: state,
      selectionHint: "",
      onRestore: () => {},
      onHome: () => {},
      onSurfaceClose: () => {},
    });
    return null;
  }

  async function reload(shared = false) {
    await act(async () => root.unmount());
    if (shared) window.history.replaceState(null, "", window.location.href);
    root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
  }

  function expectPlannerClosed() {
    const seed = buildMapSeed(window.location.search);
    expect(shouldOpenPlanningInitially(seed.mode, window.location.search)).toBe(false);
    expect(seed.filters.crawlStyle).toBe("heritage");
    expect(seed.filters.maxPrice).toBe(6);
  }

  const address = () => `${window.location.pathname}${window.location.search}`;
  const trail = () => readMapSurfaceHistory<MapSurfaceState>(window.history.state)?.map((entry) => entry.id);

  function open(entry: { id: string; title: string; venueId?: string; landmarkId?: string }) {
    act(() => {
      navigation.open({
        id: entry.id as never,
        title: entry.title,
        state: { ...EMPTY_MAP_SURFACE_STATE, venueId: entry.venueId ?? "", landmarkId: entry.landmarkId ?? "" },
      });
    });
  }

  async function back() {
    await act(async () => {
      const landed = new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
      });
      navigation.back();
      await landed;
    });
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.history.replaceState(null, "", arrival);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root.render(createElement(Harness)); });
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("keeps the planner arrival address and preserves heritage and max 6 after closing and reloading", async () => {
    expect(trail()).toEqual(["planner"]);
    expect(address()).toBe(arrival);
    await back();
    expect(trail()).toEqual([]);
    expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
    expectPlannerClosed();
    expect(new URLSearchParams(window.location.search).get("max")).toBe("6");
    await reload();
    expect(trail()).toEqual([]);
    expectPlannerClosed();
  });

  it("drops plan=1 from a pub opened over the planner, so closing a reopened planner back to it stays shut", async () => {
    open({ id: "venue", title: "The French House", venueId: "venue-french-house" });
    expect(new URLSearchParams(window.location.search).get("sel")).toBe("venue-french-house");
    expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
    open({ id: "planner", title: "Plan a pub crawl" });
    expect(trail()).toEqual(["venue", "planner"]);
    await back();
    expect(trail()).toEqual(["planner", "venue"]);
    expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
    expect(new URLSearchParams(window.location.search).get("sel")).toBe("venue-french-house");
    expectPlannerClosed();
    await reload(true);
    expect(trail()).toEqual(["venue"]);
  });

  it("drops plan=1 from a landmark story opened over the planner, and Back returns to the planner's address", async () => {
    open({ id: "landmark", title: "Big Ben", landmarkId: "big-ben" });
    expect(trail()).toEqual(["planner", "landmark"]);
    expect(new URLSearchParams(window.location.search).get("landmark")).toBe("big-ben");
    expectPlannerClosed();
    expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
    await back();
    expect(trail()).toEqual(["planner"]);
    expect(address()).toBe(arrival);
  });

  it("shares and reloads the landmark URL over the planner without reopening the planner (issue 2711)", async () => {
    open({ id: "landmark", title: "Big Ben", landmarkId: "big-ben" });
    await reload(true);
    expect(trail()).toEqual(["landmark"]);
    expect(buildMapSeed(window.location.search).landmarkId).toBe("big-ben");
    expectPlannerClosed();
  });

});
