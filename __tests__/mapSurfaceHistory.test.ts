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
import { type SurfaceEntry, type SurfaceStack } from "@/lib/surfaceStack";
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
  title: "Plan a night",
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
});

describe("Map surface open decision", () => {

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

  const mapContainer = document.createElement("div");
  const listMap = {
    getCanvasContainer: () => mapContainer, getPadding: () => ({ top: 112, bottom: 296 }),
    on: (_type: "movestart") => { },
    off: () => { },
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

  it("today: Back after a reorder restores the pre-reorder trail (R3)", async () => {
    openSurfaces(planner, venue, planner);
    await traverse(() => navigation.back());
    expect(trail()?.map((entry) => entry.id)).toEqual(["planner", "venue"]);
    expect(onRestore).toHaveBeenLastCalledWith(expect.objectContaining({ id: "venue" }));
    expect(readEntriesAboveRoot(window.history.state)).toBe(2);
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

  it("shares and reloads the landmark URL over the planner without reopening the planner (issue 2711)", async () => {
    open({ id: "landmark", title: "Big Ben", landmarkId: "big-ben" });
    await reload(true);
    expect(trail()).toEqual(["landmark"]);
    expect(buildMapSeed(window.location.search).landmarkId).toBe("big-ben");
    expectPlannerClosed();
  });

});
