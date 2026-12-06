// @vitest-environment jsdom
import { act, createElement, Fragment, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({
  maps: [] as Array<{
    emit: (event: string, payload?: unknown) => void;
    cancelPendingTileRequestsWhileZooming: boolean;
    removed: boolean;
  }>,
  placements: [] as Array<[number, number]>,
  events: [] as Array<{ name: string; props: unknown }>,
  reducedMotion: false,
  pubsWrites: null as GeoJSON.FeatureCollection[] | null,
  cameraMoves: [] as Array<[string, unknown]>,
  phone: false,
  tilesSettled: true,
}));

const auth = vi.hoisted(() => ({ getCurrentUserId: (): string | null => auth.liveId, userId: "owner-a" as string | null, liveId: "owner-a" as string | null, loading: false }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: auth.userId ? { id: auth.userId } : null, loading: auth.loading, getCurrentUserId: auth.getCurrentUserId }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/map", useRouter: () => ({ prefetch() {} }) }));
vi.mock("@/components/pal/usePalHead3D", () => ({ usePalHead3D() {} }));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: async () => new Response(null, { status: 503 }),
}));
// The map chip's age read is its own suite's (pubPalSummonOwnership); here the owner may have voice.
vi.mock("@/components/map/useCommunityPrices", () => ({ useCommunityPrices: () => ({}) }));
vi.mock("@/components/nearme/usePriceEvidenceMission", () => ({
  usePriceEvidenceMission: () => ({ mission: { venueId: "venue-a", reason: "missing" }, dismiss() {}, complete() {} }),
}));
vi.mock("@/components/nearme/PriceEvidenceMissionSlot", () => ({ default: () => null }));

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/analytics", () => ({
  trackEvent: (name: string, props?: unknown) => boundary.events.push({ name, props }),
}));
vi.mock("@/components/map/canvas/webgl", async (original) => ({
  ...await original<typeof import("@/components/map/canvas/webgl")>(),
  probeWebGl2: () => ({ hasContext: true, status: "" }),
  followMapPixelRatio: () => () => {},
}));
vi.mock("@/components/map/canvas/iconSprite", () => ({
  preloadMapIconSprite: () => {},
  resolveMissingMapIcon: () => false,
}));
vi.mock("@/components/map/canvas/buildScene", async (original) => ({
  ...await original<typeof import("@/components/map/canvas/buildScene")>(),
  assembleSceneCritical: () => {},
  assembleSceneDeferred: () => {},
}));
vi.mock("maplibre-gl", () => ({
  setWorkerUrl: () => {},
  NavigationControl: class {},
  Map: class {
    removed = false;
    cancelPendingTileRequestsWhileZooming: boolean;
    private handlers = new Map<string, Set<(payload?: unknown) => void>>();
    private canvas = document.createElement("canvas");

    constructor(private options: { container: HTMLElement; cancelPendingTileRequestsWhileZooming?: boolean }) {
      this.cancelPendingTileRequestsWhileZooming = options.cancelPendingTileRequestsWhileZooming ?? true;
      this.options.container.append(this.canvas);
      boundary.maps.push(this);
    }
    on(event: string, ...args: unknown[]) {
      const listener = args.at(-1) as (payload?: unknown) => void;
      if (!this.handlers.has(event)) this.handlers.set(event, new Set());
      this.handlers.get(event)!.add(listener);
      return this;
    }
    off(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.delete(args.at(-1) as () => void);
      return this;
    }
    once(event: string, listener: () => void) {
      const wrapped = () => { this.off(event, wrapped); listener(); };
      return this.on(event, wrapped);
    }
    emit(event: string, payload?: unknown) { for (const listener of [...this.handlers.get(event) ?? []]) listener(payload); }
    getContainer() { return this.options.container; }
    getCanvas() { return this.canvas; }
    getCanvasContainer() { return this.options.container; }
    getCenter() { return { lng: -0.1, lat: 51.5 }; }
    getZoom() { return 13; }
    getPitch() { return 0; }
    getBearing() { return 0; }
    getPadding() { return { top: 0, bottom: 0, left: 0, right: 0 }; }
    getStyle() { return { sources: {}, layers: [] }; }
    getLayer() { return undefined; }
    getSource(id: string) {
      if (id !== "pubs" || !boundary.pubsWrites) return undefined;
      return {
        setData: (data: GeoJSON.FeatureCollection) => {
          boundary.pubsWrites!.push(data);
          return Promise.resolve();
        },
      };
    }
    getBounds() { return { getWest: () => -0.2, getEast: () => 0, getSouth: () => 51.4, getNorth: () => 51.6 }; }
    project() { return { x: 200, y: 300 }; }
    queryRenderedFeatures() { return []; }
    isStyleLoaded() { return true; }
    isSourceLoaded() { return true; }
    loaded() { return true; }
    areTilesLoaded() { return boundary.tilesSettled; }
    isMoving() { return false; }
    isZooming() { return false; }
    isRotating() { return false; }
    addControl() {}
    addLayer() {}
    resize() {}
    triggerRepaint() {}
    setMissingStyleImageResolver() {}
    cameraForBounds() { return undefined; }
    fitBounds(_bounds: unknown, options: unknown) { boundary.cameraMoves.push(["bounds", options]); }
    easeTo(options: unknown) { boundary.cameraMoves.push(["ease", options]); }
    jumpTo() {}
    stop() {}
    remove() { this.removed = true; this.handlers.clear(); }
  },
  Marker: class {
    constructor(private options: { element: HTMLElement }) {}
    setLngLat(point: [number, number]) { boundary.placements.push(point); return this; }
    setOffset() { return this; }
    addTo(map: { getContainer: () => HTMLElement }) { map.getContainer().append(this.options.element); return this; }
    remove() { this.options.element.remove(); }
  },
  LngLatBounds: class {
    extend() { return this; }
    isEmpty() { return false; }
    toArray() { return [[-0.1, 51.5], [-0.09, 51.5]]; }
  },
}));

import VenuePintNeedle from "@/components/map/VenuePintNeedle";
import PalCheer from "@/components/pal/PalCheer";
import PalPostcard from "@/components/pal/PalPostcard";
import PalChatCompanion from "@/components/pal/PalChatCompanion";
import PubPalSummon from "@/components/pubpal/PubPalSummon";
import { PalTopBarButton } from "@/components/nav/PalNavButton";
import NearPriceEvidenceMission from "@/components/nearme/NearPriceEvidenceMission";
import PubMapCanvas from "@/components/PubMapCanvas";
import {
  bindDeviceAccountOwner,
  clearDeviceAccountSessionArtifacts,
  DEVICE_ACCOUNT_OWNER_KEY,
  emitDeviceIdentityChanged,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import { announceLocalPalChange, LOCAL_PAL_KEY } from "@/lib/localPal";
import { markActivePlan, readActivePlan, setActivePlanPalContext } from "@/lib/activePlan";
import { useActivePlanRoute, useActivePlanPalNextStop } from "@/components/map/pubmap/useActivePlanRoute";
import { readLegRouteOnMap, showLegRouteOnMap } from "@/lib/legRouteOnMap";
import type { LegOption } from "@/lib/legOptions";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import type { Venue } from "@/lib/venues";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { nextAreaCameraFocus } from "@/lib/mapCameraFocus";
import { applyPalMapCommand, groundPalMapResult, resetPalMap } from "@/lib/palMapCommands";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import { BASEMAP_DRAWN_EVENT } from "@/lib/performanceMarks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const route = [
  { id: "venue-a", name: "The Lamb", longitude: -0.1, latitude: 51.5, amenities: {} },
  { id: "venue-b", name: "The Crown", longitude: -0.09, latitude: 51.5, amenities: {} },
] as Venue[];
const way = (id: string): LegOption => ({
  id, kind: "walk", minutes: 6, farePence: 0, estimate: false, fastest: false, cheapest: true, fareLevel: null, walkMetres: null,
  parts: [{ mode: "walking", line: null, minutes: 6, metres: null, path: [[-0.1, 51.5], [-0.09, 51.5]] }],
});
const props: ComponentProps<typeof PubMapCanvas> = {
  venues: [], route, venueDataReady: true, selectedVenueId: "", selectedVenueRequestToken: 0,
  onVenueClick: () => {}, onRouteStopClick: () => {},
  palNextStop: { venueId: "venue-b", name: "The Crown" },
  openingCameraSettled: true, londonRestaurants: [],
  poisPath: null, transitLinesPath: null, hideLayersControl: true, ukBaseSuspended: true,
};

describe("canvas Pal delivery under TRACKING_PLAN 5.7 and F12 account isolation", () => {
  let root: Root;
  let host: HTMLElement;
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;
  let clock: number;
  let reveals: unknown[];
  const recordReveal = (event: Event) => reveals.push((event as CustomEvent).detail);

  async function frame() {
    await act(async () => {
      clock += 50;
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(clock);
    });
  }
  async function render(overrides: Partial<typeof props> = {}) {
    await act(async () => root.render(createElement(PubMapCanvas, { ...props, ...overrides })));
  }
  async function ready() {
    await act(async () => {
      boundary.maps.at(-1)!.emit("style.load");
      boundary.maps.at(-1)!.emit("render");
    });
    await frame();
  }
  const leads = () => boundary.events.filter(({ name }) => name === "pal_lead_started");
  async function choose(id: string) {
    await act(async () => showLegRouteOnMap({ legKey: "venue-a>venue-b", option: way(id) }));
  }

  beforeEach(() => {
    auth.userId = auth.liveId = "owner-a";
    auth.loading = false;
    boundary.maps = [];
    boundary.placements = [];
    boundary.events = [];
    boundary.reducedMotion = false;
    boundary.pubsWrites = null;
    boundary.cameraMoves = [];
    boundary.phone = false;
    boundary.tilesSettled = true;
    frames = new Map();
    nextFrame = 0;
    clock = 0;
    reveals = [];
    window.addEventListener(MAP_PIN_REVEAL_EVENT, recordReveal);
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: (boundary.reducedMotion && query.includes("prefers-reduced-motion"))
        || (boundary.phone && query.includes("max-width: 640px")),
      addEventListener() {}, removeEventListener() {},
    }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON() {},
    });
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    window.localStorage.clear();
    window.localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "owner-a");
    const now = "2026-01-01T12:00:00.000Z";
    window.localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({
      ...DEFAULT_PAL_DRAFT, id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001", ownerId: "owner-a", name: "Ripley",
      muted: false, hidden: false, proposalPreferences: {}, masteryPoints: 0,
      createdAt: now, updatedAt: now,
    }));
    markActivePlan("11111111-1111-4111-8111-111111111111", new Date().toISOString(), Date.now(), "owner-a");
    showLegRouteOnMap(null);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    window.removeEventListener(MAP_PIN_REVEAL_EVENT, recordReveal);
    resetPalMap();
    host.remove();
    showLegRouteOnMap(null);
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the pub list notice when the canvas mounts after the venue read failed", async () => {
    await render({ venueDataFailed: true, onReloadVenueData: () => {} });
    await ready();

    expect(host.querySelector(".mapSoftRetry")?.textContent).toBe("The pub list hasn't loaded. Try again.Retry");
  });

  describe.each([false, true])("opening tile lifecycle, reduced motion: %s", (reducedMotion) => {
    const tile = {
      sourceId: "openmaptiles",
      source: { type: "vector" },
      tile: { state: "loaded", tileID: { key: "opening-tile" } },
    };

    it("preserves flight tiles until the first idle, then restores cancellation", async () => {
      boundary.reducedMotion = reducedMotion;
      await render();
      const map = boundary.maps.at(-1)!;
      expect(map.cancelPendingTileRequestsWhileZooming).toBe(reducedMotion);

      await act(async () => map.emit("idle"));

      expect(map.cancelPendingTileRequestsWhileZooming).toBe(true);
    });

    it("carries a current-style tile into the national flight reveal only with motion", async () => {
      boundary.reducedMotion = reducedMotion;
      await render({ nationalBrowse: true });
      const map = boundary.maps.at(-1)!;
      await act(async () => {
        map.emit("style.load");
        map.emit("sourcedata", tile);
        map.emit("render");
      });
      await frame();
      expect(reveals).toEqual([]);

      await act(async () => map.emit("render"));

      if (reducedMotion) {
        expect(reveals).toEqual([]);
        await act(async () => {
          map.emit("sourcedata", tile);
          map.emit("render");
        });
      }
      expect(reveals).toEqual([{ reason: "tiles", generation: 1 }]);
      await act(async () => map.emit("render"));
      expect(reveals).toHaveLength(1);
    });

    it("a national overview requires fresh basemap paint after a style replacement", async () => {
      boundary.reducedMotion = reducedMotion;
      await render({ nationalBrowse: true });
      await ready();
      const map = boundary.maps.at(-1)!;
      expect(reveals).toEqual([]);
      await act(async () => {
        map.emit("sourcedata", tile);
        map.emit("render");
      });
      expect(reveals).toEqual([{ reason: "tiles", generation: 1 }]);

      await ready();
      await act(async () => map.emit("render"));
      expect(reveals).toEqual([{ reason: "tiles", generation: 1 }]);

      await act(async () => {
        map.emit("sourcedata", tile);
        map.emit("render");
      });
      expect(reveals).toEqual([
        { reason: "tiles", generation: 1 },
        { reason: "tiles", generation: 2 },
      ]);
    });
  });

  it("reveals a desktop city map from its own pins, with no basemap tile", async () => {
    boundary.pubsWrites = [];
    await render({ venues: route, venueDataReady: true });
    await ready();
    expect(reveals).toEqual([]);
    for (let i = 0; i < 3; i += 1) {
      await act(async () => boundary.maps.at(-1)!.emit("render"));
      await frame();
    }
    expect(reveals).toEqual([{ reason: "pins", generation: 1 }]);
  });

  describe("the streets mark", () => {
    const tile = {
      sourceId: "openmaptiles",
      source: { type: "vector" },
      tile: { state: "loaded", tileID: { key: "street-tile" } },
    };
    const streetsDrawn = () => performance.getEntriesByName(BASEMAP_DRAWN_EVENT).length > 0;
    // The mark is read off the document's real performance timeline, which
    // the suite's default fake timers would replace.
    beforeEach(() => {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
      performance.clearMarks();
    });

    it("marks the first frame a basemap tile painted and every tile in view settled", async () => {
      await render();
      await ready();
      const map = boundary.maps.at(-1)!;
      expect(streetsDrawn()).toBe(false);

      boundary.tilesSettled = false;
      await act(async () => {
        map.emit("sourcedata", tile);
        map.emit("render");
      });
      expect(streetsDrawn()).toBe(false);

      boundary.tilesSettled = true;
      await act(async () => map.emit("render"));
      expect(streetsDrawn()).toBe(true);
    });

    it("refuses settled tiles while one of them failed", async () => {
      await render();
      await ready();
      const map = boundary.maps.at(-1)!;
      await act(async () => {
        map.emit("sourcedata", tile);
        map.emit("error", {
          error: { message: "Failed to fetch" },
          sourceId: "openmaptiles",
          source: { type: "vector" },
          tile: { tileID: { key: "broken-tile", canonical: { x: 1, y: 2, z: 13 } } },
        });
        map.emit("render");
      });
      expect(streetsDrawn()).toBe(false);
    });

    it("clears the mark an earlier map left, so a return to /map waits for its own streets", async () => {
      performance.mark(BASEMAP_DRAWN_EVENT);
      await render();
      expect(streetsDrawn()).toBe(false);
    });
  });

  it.each(["pointer", "touch"])("holds Pal framing during stationary %s contact on a numbered pick", async (contact) => {
    await render();
    await ready();
    const picks = route.map((venue, index) => ({
      number: index + 1, venueId: venue.id, name: venue.name, lng: venue.longitude, lat: venue.latitude,
    }));
    await act(async () => {
      groundPalMapResult(route.map(({ id }) => id));
      applyPalMapCommand({ kind: "showPicks", picks });
    });
    await frame();
    const pick = host.querySelector<HTMLButtonElement>(".palPick")!;
    expect(pick).not.toBeNull();
    const moves = boundary.cameraMoves.length;
    const event = (type: string) => Object.assign(new Event(type, { bubbles: true }),
      contact === "pointer" ? { pointerId: 1 } : { changedTouches: [{ identifier: 1 }] });
    await act(async () => {
      pick.dispatchEvent(event(contact === "pointer" ? "pointerdown" : "touchstart"));
      applyPalMapCommand({ kind: "showPicks", picks });
    });
    await frame();
    expect(boundary.cameraMoves).toHaveLength(moves);
    expect(pick.isConnected).toBe(false);
    await act(async () => {
      (contact === "touch" ? pick : window).dispatchEvent(event(contact === "pointer" ? "pointerup" : "touchend"));
    });
    clock += 2_000;
    await act(async () => { applyPalMapCommand({ kind: "showPicks", picks }); });
    await frame();
    expect(boundary.cameraMoves).toHaveLength(moves + 1);
  });

  describe.each([false, true])("retained selection with the canvas mounted: %s", (mounted) => {
    describe.each(["route", "area", "search", "nearby"] as const)("competing with %s", (action) => {
      it.each([false, true])("keeps user action order, selection newest: %s", async (selectionNewest) => {
        const selectionToken = selectionNewest ? 0 : nextCameraRequestToken();
        const otherToken = nextCameraRequestToken();
        const competing = action === "route" ? { routeRequestToken: otherToken }
          : action === "area" ? { focusPoint: nextAreaCameraFocus({ center: [-0.2, 51.6], zoom: 15 }) }
          : action === "search" ? { searchRecoveryToken: otherToken }
          : { nearbyRequestToken: otherToken, userLocation: { lat: 51.55, lng: -0.15 } };
        const selectedVenueRequestToken = selectionNewest ? nextCameraRequestToken() : selectionToken;
        const selection = { venues: route, selectedVenueId: "venue-a", selectedVenueRequestToken };
        if (mounted) await render(selection);
        await render({ ...selection, ...competing });
        await ready();
        await frame();
        expect(boundary.cameraMoves).toHaveLength(1);
        if (selectionNewest) {
          expect(boundary.cameraMoves[0]).toEqual(["ease", expect.objectContaining({ center: [-0.1, 51.5] })]);
        } else if (action === "route" || action === "search") {
          expect(boundary.cameraMoves[0]?.[0]).toBe("bounds");
        } else {
          expect(boundary.cameraMoves[0]).toEqual(["ease", expect.objectContaining({
            center: action === "area" ? [-0.2, 51.6] : [-0.15, 51.55],
          })]);
        }
      });
    });
  });

  it.each(["route", "area", "search", "nearby"] as const)("discards a cold selection sheet callback after a newer %s request", async (action) => {
    boundary.phone = true;
    const selection = { venues: route, selectedVenueId: "venue-a", selectedVenueRequestToken: nextCameraRequestToken() };
    await render(selection);
    await ready();
    expect(boundary.cameraMoves).toHaveLength(0);
    const token = nextCameraRequestToken();
    const competing = action === "route" ? { routeRequestToken: token }
      : action === "area" ? { focusPoint: nextAreaCameraFocus({ center: [-0.2, 51.6], zoom: 15 }) }
      : action === "search" ? { searchRecoveryToken: token }
      : { nearbyRequestToken: token, userLocation: { lat: 51.55, lng: -0.15 } };
    await render({ ...selection, ...competing });
    await frame();
    expect(boundary.cameraMoves).toHaveLength(1);
    expect(boundary.cameraMoves[0]?.[0]).toBe(action === "route" || action === "search" ? "bounds" : "ease");
    clock += 1_000;
    await frame();
    await frame();
    expect(boundary.cameraMoves).toHaveLength(1);
  });

  // The cold-load contract requires a source write after scene readiness,
  // even when the venue array did not change. Losing it delays the pin reveal.
  it.each(["before", "after"] as const)("sends venue data that arrives %s map readiness to the pubs source", async (arrival) => {
    await render({ venues: [], venueDataReady: false });
    if (arrival === "before") {
      await render({ venues: route, venueDataReady: true });
    }
    boundary.pubsWrites = [];
    await ready();
    if (arrival === "after") {
      boundary.pubsWrites.length = 0;
      await render({ venues: route, venueDataReady: true });
    }
    expect(boundary.pubsWrites).toHaveLength(1);
    expect(boundary.pubsWrites[0]?.features).toEqual([
      expect.objectContaining({ geometry: { type: "Point", coordinates: [-0.1, 51.5] }, properties: expect.objectContaining({ id: "venue-a" }) }),
      expect.objectContaining({ geometry: { type: "Point", coordinates: [-0.09, 51.5] }, properties: expect.objectContaining({ id: "venue-b" }) }),
    ]);
  });

  it("emits on placement, retains the count across rebuilds, and counts a new choice", async () => {
    await render();
    await ready();
    await choose("walk");
    expect(leads()).toHaveLength(0);
    const before = boundary.placements.length;
    await frame();
    expect(boundary.placements.length).toBeGreaterThan(before);
    expect(leads()).toEqual([{ name: "pal_lead_started", props: undefined }]);
    await frame();
    expect(leads()).toHaveLength(1);
    await choose("walk");
    await frame();
    expect(leads()).toHaveLength(1);

    await render({ cityId: "manchester" });
    expect(boundary.maps).toHaveLength(2);
    expect(boundary.maps[0]!.removed).toBe(true);
    await ready();
    await frame();
    expect(host.querySelector(".palMapMarker")).not.toBeNull();
    expect(leads()).toHaveLength(1);

    await choose("scenic-walk");
    await frame();
    expect(leads()).toHaveLength(2);
    await frame();
    expect(leads()).toHaveLength(2);
  });

  it.each(["same-tab switch", "cross-tab switch", "sign-out", "provider sign-out"])(
    "retires the own marker and its actions under F12 after %s without rebuilding the map",
    async (transition) => {
      boundary.reducedMotion = true;
      const openStop = vi.fn();
      await render({ onRouteStopClick: openStop });
      await ready();
      const marker = host.querySelector<HTMLElement>(".palMapMarker")!;
      expect(marker.getAttribute("aria-label")).toBe("Next stop: The Crown");
      marker.click();
      expect(openStop).toHaveBeenCalledExactlyOnceWith("venue-b");
      openStop.mockClear();

      await act(async () => emitDeviceIdentityChanged());
      expect(host.querySelector(".palMapMarker")).toBe(marker);

      await act(async () => {
        if (transition === "provider sign-out") {
          auth.userId = auth.liveId = null;
        } else if (transition === "sign-out") {
          auth.userId = auth.liveId = null;
          releaseDeviceAccountOwner(window.localStorage, window.sessionStorage);
        } else {
          if (transition === "same-tab switch") auth.userId = auth.liveId = "owner-b";
          bindDeviceAccountOwner("owner-b", window.localStorage, window.sessionStorage);
        }
        if (transition === "cross-tab switch") {
          window.dispatchEvent(new StorageEvent("storage", { key: DEVICE_ACCOUNT_OWNER_KEY }));
        } else {
          emitDeviceIdentityChanged();
        }
      });
      expect(host.querySelector(".palMapMarker")).toBeNull();
      expect(marker.isConnected).toBe(false);
      marker.click();
      marker.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      marker.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      expect(openStop).not.toHaveBeenCalled();

      await render({ selectedVenueId: "venue-a", onRouteStopClick: openStop });
      await choose("walk");
      await frame();
      await render({ route: [], venues: route, selectedVenueId: "venue-b", onRouteStopClick: openStop });
      await frame();
      expect(host.querySelector(".palMapMarker")).toBeNull();
      expect(leads()).toHaveLength(0);
      expect(boundary.maps).toHaveLength(1);
      expect(boundary.maps[0]!.removed).toBe(false);
    },
  );

  it.each(["switch", "provider sign-out"])("retires A's chosen path before B activates the same leg after %s", async (transition) => {
    boundary.reducedMotion = true;
    await render();
    await ready();
    await choose("walk");
    expect(readLegRouteOnMap()?.option.id).toBe("walk");
    expect(leads()).toHaveLength(1);
    const oldPal = JSON.parse(localStorage.getItem(LOCAL_PAL_KEY)!);
    if (transition === "provider sign-out") {
      await act(async () => {
        auth.userId = auth.liveId = null;
        clearDeviceAccountSessionArtifacts(sessionStorage);
        emitDeviceIdentityChanged();
      });
      expect(readLegRouteOnMap()).toBeNull();
      expect(host.querySelector(".palMapMarker")).toBeNull();
    }
    await act(async () => {
      auth.userId = auth.liveId = "owner-b";
      bindDeviceAccountOwner("owner-b", localStorage, sessionStorage);
      localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({ ...oldPal, id: "pal-b", ownerId: "owner-b", name: "Moss" }));
      markActivePlan("22222222-2222-4222-8222-222222222222", new Date().toISOString(), Date.now(), "owner-b");
      emitDeviceIdentityChanged();
      announceLocalPalChange();
    });
    await render();
    await frame();
    expect(readLegRouteOnMap()).toBeNull();
    expect(host.querySelector(".palMapMarker")?.getAttribute("aria-label")).toBe("Next stop: The Crown");
    expect(leads()).toHaveLength(1);
    await choose("walk");
    expect(leads()).toHaveLength(2);
    expect(boundary.maps).toHaveLength(1);
  });

  it.each(["account switch", "provider sign-out"])(
    "isolates every mounted cached Pal consumer on /map after %s under F12",
    async (transition) => {
      boundary.reducedMotion = true;
      const openStop = vi.fn();
      const consumers = () => createElement(Fragment, null,
        createElement(PubMapCanvas, { ...props, onRouteStopClick: openStop }),
        createElement(VenuePintNeedle, { venueId: "venue-xjf3n0", priceGbp: 5 }),
        createElement(PalCheer, { moment: "crawl-finished", stops: 2 }),
        createElement(PalPostcard, { stops: ["The Lamb", "The Crown"], title: "The night", completedAt: null }),
        createElement(PalTopBarButton, { pathname: "/map" }),
        createElement(PubPalSummon),
        createElement(PalChatCompanion, { owner: auth.userId, state: "idle" }),
        createElement(NearPriceEvidenceMission, { cards: route as unknown as ComponentProps<typeof NearPriceEvidenceMission>["cards"], enabled: true }),
      );
      const renderConsumers = () => act(async () => root.render(consumers()));
      const assertPersonal = (name: string | null) => {
        expect(Boolean(host.querySelector(".venuePintNeedlePal"))).toBe(name !== null);
        expect(host.querySelector(".palCheer")?.textContent ?? "").toBe(name ? `${name} walked all 2 stops with you.` : "");
        expect(host.querySelector(".palTopBarDoor")?.getAttribute("aria-label")).toBe(name ? `Pub Pal, ${name}` : "Pub Pal");
        expect(host.querySelector(".palSummon")?.getAttribute("aria-label") ?? null).toBe(name ? `Summon ${name}, your Pub Pal` : null);
        expect(host.querySelector(".palPostcardHeading")?.textContent ?? null).toBe(name ? `A postcard from ${name}` : null);
        expect(Boolean(host.querySelector(".palChatCompanion [data-genome]"))).toBe(name !== null);
        const quest = host.querySelector("[data-testid='pal-quest']");
        if (name) expect(quest?.textContent).toContain(name);
        else expect(quest).toBeNull();
      };
      await renderConsumers();
      await ready();
      assertPersonal("Ripley");
      const oldMarker = host.querySelector<HTMLElement>(".palMapMarker")!;
      expect(oldMarker.getAttribute("aria-label")).toBe("Next stop: The Crown");
      oldMarker.click();
      expect(openStop).toHaveBeenCalledExactlyOnceWith("venue-b");
      openStop.mockClear();
      const cachedA = localStorage.getItem(LOCAL_PAL_KEY)!;
      await act(async () => {
        auth.liveId = transition === "account switch" ? "owner-b" : null;
        if (transition === "account switch") localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "owner-b");
        emitDeviceIdentityChanged();
      });
      assertPersonal(null);
      expect(host.querySelector(".palMapMarker")).toBeNull();
      expect(oldMarker.isConnected).toBe(false);
      oldMarker.click();
      oldMarker.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      oldMarker.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      expect(openStop).not.toHaveBeenCalled();
      expect(localStorage.getItem(LOCAL_PAL_KEY)).toBe(cachedA);
      if (transition === "provider sign-out") expect(localStorage.getItem(DEVICE_ACCOUNT_OWNER_KEY)).toBe("owner-a");
      auth.userId = auth.liveId;
      await renderConsumers();
      assertPersonal(null);
      if (transition === "account switch") {
        await act(async () => {
          localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({ ...JSON.parse(cachedA), id: "pal-b", ownerId: "owner-b", name: "Moss" }));
          announceLocalPalChange();
        });
        assertPersonal("Moss");
        const newMarker = host.querySelector<HTMLElement>(".palMapMarker")!;
        expect(newMarker).not.toBe(oldMarker);
        expect(newMarker.getAttribute("aria-label")).not.toBe("Next stop: The Crown");
        newMarker.click();
        expect(openStop).not.toHaveBeenCalled();
      }
      await choose("walk");
      await frame();
      expect(boundary.maps).toHaveLength(1);
      expect(boundary.maps[0]!.removed).toBe(false);
    },
  );

  it("retires account A's map route and actions when B opens Pal and returns", async () => {
    boundary.reducedMotion = true;
    const openStop = vi.fn();
    const planId = "11111111-1111-4111-8111-111111111111";
    const stops = route.map((v, position) => ({ venueId: v.id, venueName: v.name, position }));
    vi.mocked(fetch).mockImplementation(async (input) => new Response(JSON.stringify(
      String(input) === `/api/plans/${planId}` ? { stops } : {},
    ), { status: String(input) === `/api/plans/${planId}` ? 200 : 503 }));
    function MapJourney() {
      const activeStops = useActivePlanRoute();
      const activeRoute = activeStops.map(stop => route.find(v => v.id === stop.venueId)!);
      const { palNextStop } = useActivePlanPalNextStop(activeStops, activeRoute, false, new Map(route.map(v => [v.id, v])));
      return createElement(Fragment, null,
        createElement("output", { "data-testid": "retained-route" }, activeStops.map(stop => stop.venueId).join(",")),
        createElement(PubMapCanvas, { ...props, route: activeRoute, palNextStop, onRouteStopClick: openStop }),
        createElement(PubPalSummon),
      );
    }
    await act(async () => root.render(createElement(MapJourney)));
    await ready();
    expect(host.querySelector("output")?.textContent).toBe("venue-a,venue-b");
    const oldMarker = host.querySelector<HTMLElement>(".palMapMarker")!;
    expect(oldMarker.getAttribute("aria-label")).toBe("Next stop: The Crown");
    oldMarker.click();
    expect(openStop).toHaveBeenCalledExactlyOnceWith("venue-b");
    openStop.mockClear();
    const oldPal = JSON.parse(localStorage.getItem(LOCAL_PAL_KEY)!);
    await act(async () => {
      auth.userId = auth.liveId = "owner-b";
      bindDeviceAccountOwner("owner-b", localStorage, sessionStorage);
      localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({ ...oldPal, id: "pal-b", ownerId: "owner-b", name: "Moss" }));
      setActivePlanPalContext({ id: "pal-b", name: "Moss" }, "owner-b");
      emitDeviceIdentityChanged();
      announceLocalPalChange();
    });
    await act(async () => root.render(createElement(MapJourney)));
    await choose("walk");
    await frame();
    expect(readActivePlan()?.ownerId).toBe("owner-a");
    expect(host.querySelector("output")?.textContent).toBe("");
    expect(host.querySelector(".palSummon small")?.textContent).not.toContain("Stop");
    expect(host.querySelector("[aria-label='Next stop: The Crown']")).toBeNull();
    oldMarker.click();
    expect(openStop).not.toHaveBeenCalled();
    expect(leads()).toHaveLength(0);
    expect(boundary.maps).toHaveLength(1);
    expect(boundary.maps[0]!.removed).toBe(false);
  });

  it.each(["signed-out", "loading"])("creates no own marker for a %s account with a retained cache", async (state) => {
    if (state === "signed-out") auth.userId = auth.liveId = null;
    else auth.loading = true;
    await render();
    await ready();
    await choose("walk");
    await frame();
    expect(host.querySelector(".palMapMarker")).toBeNull();
    expect(leads()).toHaveLength(0);
  });

  it("does not count a choice cancelled before placement", async () => {
    await render();
    await ready();
    await choose("walk");
    await act(async () => showLegRouteOnMap(null));
    await frame();
    expect(leads()).toHaveLength(0);
    await choose("walk");
    await frame();
    expect(leads()).toHaveLength(1);
  });

  it.each(["muted", "reduced motion"])("counts stationary placement once with %s", async (state) => {
    if (state === "muted") {
      const pal = JSON.parse(window.localStorage.getItem(LOCAL_PAL_KEY)!);
      window.localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({ ...pal, muted: true }));
    } else boundary.reducedMotion = true;
    await render();
    await ready();
    await choose("walk");
    expect(leads()).toEqual([{ name: "pal_lead_started", props: undefined }]);
    await frame();
    expect(leads()).toHaveLength(1);
  });

  it.each(["missing", "hidden"])("does not count a %s Pal", async (state) => {
    if (state === "missing") window.localStorage.removeItem(LOCAL_PAL_KEY);
    else {
      const pal = JSON.parse(window.localStorage.getItem(LOCAL_PAL_KEY)!);
      window.localStorage.setItem(LOCAL_PAL_KEY, JSON.stringify({ ...pal, hidden: true }));
    }
    await render();
    await ready();
    await choose("walk");
    await frame();
    expect(host.querySelector(".palMapMarker")).toBeNull();
    expect(leads()).toHaveLength(0);
  });
});
