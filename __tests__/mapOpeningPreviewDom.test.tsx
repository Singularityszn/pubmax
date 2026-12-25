// @vitest-environment jsdom
import { LAST_MAP_PICTURE_KEY, saveLastMapPicture, type LastMapPicture } from "@/lib/lastMapPicture";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapOpeningPreview from "@/components/map/MapOpeningPreview";
import {
  MAP_OPENING_FRAME_EVENT,
  MAP_OPENING_PREVIEW_CAMERA,
  MAP_OPENING_PREVIEW_DONE_MARK,
  MAP_OPENING_PREVIEW_RETRACT_EVENT,
  MAP_OPENING_PREVIEW_TURN_EVENT,
  type MapOpeningFrame,
} from "@/lib/mapOpeningPreview";
import type { OpeningPreviewDisc } from "@/lib/mapOpeningPreviewDiscs";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import { seedCrawlState } from "@/lib/crawlSeed";
import { MAP_LINK_TAG } from "@/lib/mapLinkTags";
import { markMapLocationExposure, TAB_VIEW_KEY } from "@/lib/mapLocationExposure";
import { MAP_RESUME_MAX_AGE_MS } from "@/lib/mapResumeLimits";
import { MOBILE_MAP_SESSION_KEY } from "@/lib/mobileShell";
import {
  BASEMAP_DRAWN_EVENT,
  FIRST_PINS_SEEN_KEY,
  PINS_VISIBLE_EVENT,
} from "@/lib/performanceMarks";

const themeInit = readFileSync(join(process.cwd(), "public/theme-init.js"), "utf8");

function runThemeInit(pathname: string, search = "", native = false) {
  const page = {
    ...(native ? { Capacitor: { isNativePlatform: () => true } } : {}),
    location: { pathname, search, hash: "", replace: () => {} },
    localStorage,
    sessionStorage,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    matchMedia: (query: string) => ({
      matches: query.includes("portrait") && window.innerHeight >= window.innerWidth,
    }),
    navigator: { webdriver: false },
  };
  const script = document.createElement("script");
  script.dataset.mapResumeMaxAgeMs = String(MAP_RESUME_MAX_AGE_MS);
  script.dataset.mapLinkTag = MAP_LINK_TAG.source;
  const current = vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
  try { new Function("window", themeInit)(page); } finally { current.mockRestore(); }
  return page;
}

const DISC: OpeningPreviewDisc = {
  id: 161,
  lng: -0.1325,
  lat: 51.5134,
  x: -50,
  y: 30,
  priceGbp: 5.2,
  figure: "£5.20",
  count: 93,
  figureBand: 0,
  priceKey: 5200,
};

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.mapPreview;
  delete document.documentElement.dataset.mapPreviewDiscs;
  delete document.documentElement.dataset.faceHold;
  delete document.documentElement.dataset.mapSearch;
  performance.clearMarks();
  delete (window as { __pubmaxOpeningFrame?: unknown }).__pubmaxOpeningFrame;
});

const WIDE_PICTURE = {
  rect: { x: -1082, y: -950, width: 2164, height: 1518 },
  light: "/landing/map-opening/london-light-wide.webp",
  dark: "/landing/map-opening/london-dark-wide.webp",
};

describe("the pre-paint gate in public/theme-init.js", () => {
  it.each([
    ["/map", "/map", ""],
    ["/map/london", "/map/london", ""],
    ["a shared pub link", "/map", "?sel=venue-1"],
    ["a tagged link", "/map", "?utm_source=poster&utm_medium=poster&fbclid=x"],
    ["a tagged London link", "/map/london", "?gclid=x"],
  ])("turns the preview on for a cold first visit to %s", (_label, pathname, search) => {
    runThemeInit(pathname, search);
    expect(document.documentElement.dataset.mapPreview).toBe("on");
  });

  it.each([
    ["another route", "/near", ""],
    ["another city", "/map/manchester", ""],
    ["a query naming another view", "/map", "?lens=wine"],
    ["a shared pub link that names another view", "/map", "?sel=venue-1&lens=wine"],
    ["a tagged shared pub link", "/map", "?sel=venue-1&utm_source=x"],
    ["a tagged search", "/map", "?q=Soho&utm_source=x"],
    ["a tagged plan", "/map", "?plan=abc&fbclid=x"],
    ["a tagged camera", "/map", "?lat=51.5&lng=-0.1&gclid=x"],
    ["a tagged offer", "/map", "?src=poster&utm_medium=poster"],
  ])("leaves it off for %s", (_label, pathname, search) => {
    runThemeInit(pathname, search);
    expect(document.documentElement.dataset.mapPreview).toBeUndefined();
  });

  describe("for a returning visitor", () => {
    const session = {
      cityId: "london" as const, viewport: null, cameraProvenance: null, filters: seedCrawlState("").filters,
      nightArea: null, openSheet: null, selectedVenueId: null, poiHidden: null,
    };
    let saveMapSession: typeof import("@/lib/mapReturnOpening").saveMapSession;
    const leave = (change: Partial<Parameters<typeof saveMapSession>[0]> = {}) => saveMapSession({ ...session, ...change });
    const forgetLocation = () => {
      sessionStorage.clear();
      delete (window as { __pubmaxMapLocationExposed?: boolean }).__pubmaxMapLocationExposed;
    };
    beforeEach(async () => {
      forgetLocation();
      vi.resetModules();
      ({ saveMapSession } = await import("@/lib/mapReturnOpening"));
      vi.stubGlobal("innerWidth", 390);
      vi.stubGlobal("innerHeight", 844);
      localStorage.setItem(FIRST_PINS_SEEN_KEY, "1");
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      forgetLocation();
    });

    const viewKey = "map-resume:v2:london:view";
    const view = {
      version: 2, cityId: "london", cameraProvenance: { version: 1, source: "public-place" },
      viewport: { center: [-0.105, 51.512], zoom: 15, pitch: 25, bearing: 5 },
    };
    it.each([
      ["expired", { savedAt: Date.now() - MAP_RESUME_MAX_AGE_MS - 1 }],
      ["future", { savedAt: Date.now() + MAP_RESUME_MAX_AGE_MS }],
      ["wrong version", { version: 1 }],
      ["wrong city", { cityId: "manchester" }],
      ["non-numeric date", { savedAt: "123" }],
      ["broken JSON", null],
    ] as const)("ignores a rejected resume record (%s)", (_, change) => {
      leave();
      localStorage.setItem(viewKey, change ? JSON.stringify({ ...view, savedAt: Date.now(), ...change }) : "{");
      runThemeInit("/map/london");
      expect(document.documentElement.dataset.mapPreview).toBe("on");
    });

    it.each(["", "?utm_source=x"])("turns the preview on for a phone whose map opens on London again at %s", (search) => {
      leave();
      runThemeInit("/map", search);
      expect(document.documentElement.dataset.mapPreview).toBe("on");
    });

    it("turns it on again after a new map opens on London, once a refused location request is over", async () => {
      markMapLocationExposure();
      forgetLocation();
      vi.resetModules();
      ({ saveMapSession } = await import("@/lib/mapReturnOpening"));
      leave();
      runThemeInit("/map");
      expect(document.documentElement.dataset.mapPreview).toBe("on");
    });

    it("keeps the answer withdrawn for other tabs when the location read came before the map's code", async () => {
      leave({ openSheet: "venue" });
      const openMap = saveMapSession;
      markMapLocationExposure();
      vi.resetModules();
      ({ saveMapSession } = await import("@/lib/mapReturnOpening"));
      leave();
      forgetLocation();
      openMap(session);
      runThemeInit("/map");
      expect(document.documentElement.dataset.mapPreview).toBeUndefined();
    });

    it("drops another map's answer when a map that read the location saves a filter", async () => {
      const locatedMap = saveMapSession;
      markMapLocationExposure();
      locatedMap(session);
      forgetLocation();
      vi.resetModules();
      ({ saveMapSession } = await import("@/lib/mapReturnOpening"));
      leave();
      locatedMap({ ...session, filters: { ...session.filters, maxPrice: 5 } });
      runThemeInit("/map");
      expect(document.documentElement.dataset.mapPreview).toBeUndefined();
    });

    it.each<[string, () => void, string?]>([
      ["no saved visit", () => {}],
      ["a saved filter", () => leave({ filters: { ...session.filters, maxPrice: 5 } })],
      ["a saved area", () => leave({ nightArea: "shoreditch" })],
      ["a sheet left open", () => leave({ openSheet: "planner" })],
      ["another city", () => leave({ cityId: "manchester" })],
      ["a saved camera", () => leave({ viewport: { center: [-0.1, 51.5], zoom: 15, pitch: 0, bearing: 0 } })],
      ["a visit that read the location", () => { markMapLocationExposure(); leave(); }],
      ["a location read on another page since", () => { leave(); markMapLocationExposure(); forgetLocation(); }],
      ["an open map that saves after another tab read the location", () => {
        leave(); markMapLocationExposure(); forgetLocation(); leave(); leave();
      }],
      ["an open map that closes a sheet after another tab read the location", () => {
        leave(); leave({ openSheet: "venue" }); markMapLocationExposure(); forgetLocation(); leave(); leave();
      }],
      ["a session the browser could not keep", () => {
        leave();
        const setItem = Storage.prototype.setItem;
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
          if (key === MOBILE_MAP_SESSION_KEY) throw new Error("full");
          setItem.call(this, key, value);
        });
        leave();
        vi.restoreAllMocks();
      }],
      ["a resumed camera", () => { leave(); localStorage.setItem(viewKey, JSON.stringify({ ...view, savedAt: Date.now() })); }],
      ["a view this tab holds", () => { leave(); sessionStorage.setItem(TAB_VIEW_KEY, "{}"); }],
      ["a shared pub link", () => leave(), "?sel=venue-1"],
      ["a tagged shared pub link", () => leave(), "?sel=venue-1&utm_source=x"],
      ["a desktop", () => { leave(); vi.stubGlobal("innerWidth", 1440); }],
      ["a short wide window", () => { leave(); vi.stubGlobal("innerWidth", 420); vi.stubGlobal("innerHeight", 360); }],
    ])("leaves it off for %s", (_label, arrange, search = "") => {
      arrange();
      runThemeInit("/map", search);
      expect(document.documentElement.dataset.mapPreview).toBeUndefined();
    });

    describe("with a picture of the last map", () => {
      const keep = (change: Partial<LastMapPicture> = {}) => saveLastMapPicture({
        at: Date.now(), w: 1440, h: 900, theme: "light", box: [0, 0, 1440, 900], bearing: 0,
        src: "data:image/jpeg;base64,AA==", ...change,
      });
      beforeEach(() => {
        vi.stubGlobal("innerWidth", 1440);
        vi.stubGlobal("innerHeight", 900);
        localStorage.setItem("pubmax-theme", "light");
      });

      it.each(["", "?utm_source=x&ttclid=y"])("loads it on a desktop that opens on London again at %s", (search) => {
        leave();
        keep();
        expect(runThemeInit("/map", search)).toHaveProperty("__pubmaxLastMap.bearing", 0);
        expect(document.documentElement.dataset.mapPreview).toBeUndefined();
      });

      it("keeps the prices a tap can open on an upright phone", () => {
        vi.stubGlobal("innerWidth", 390);
        vi.stubGlobal("innerHeight", 844);
        leave();
        keep({ w: 390, h: 844 });
        runThemeInit("/map");
        expect(document.documentElement.dataset.mapPreview).toBe("on");
      });

      it.each<[string, () => void]>([
        ["a location read since", () => { keep(); markMapLocationExposure(); forgetLocation(); }],
        ["another screen size", () => keep({ w: 1280 })],
        ["another theme", () => keep({ theme: "dark" })],
        ["a picture over 14 days old", () => keep({ at: Date.now() - 15 * 24 * 60 * 60 * 1000 })],
        ["a damaged picture", () => localStorage.setItem(LAST_MAP_PICTURE_KEY, "{")],
      ])("leaves it off for %s", (_label, arrange) => {
        leave();
        arrange();
        expect(runThemeInit("/map")).not.toHaveProperty("__pubmaxLastMap");
        expect(document.documentElement.dataset.mapPreview).toBeUndefined();
      });
    });
  });

  it("erases a legacy location before applying the ordinary preview gate", () => {
    localStorage.setItem("pubmax:map-opening-location:v1", JSON.stringify({ lat: 51.5, lng: -0.1 }));
    runThemeInit("/map");
    expect(localStorage.getItem("pubmax:map-opening-location:v1")).toBeNull();
    expect(document.documentElement.dataset.mapPreview).toBe("on");
  });
});

describe("the early search gate in public/theme-init.js", () => {
  it.each([
    ["/map", "", undefined],
    ["/map", "?q=Soho&utm_source=x", undefined],
    ["/map", "?igsh=x&msclkid=y", undefined],
    ["/map", "?sel=venue-1&utm_source=x", "off"],
    ["/map", "?sel=venue-1", "off"],
    ["/map", "?mode=build", "off"],
    ["/map", "?q=Soho&log=1", "off"],
    ["/near", "", "off"],
  ])("on %s%s the mark is %s", (pathname, search, mark) => {
    runThemeInit(pathname, search);
    expect(document.documentElement.dataset.mapSearch).toBe(mark);
  });
});

describe("the cold-map face hold in public/theme-init.js", () => {
  it.each(["/map", "/map/london"])("holds the faces on a cold visit to %s", (pathname) => {
    runThemeInit(pathname, "?sel=venue-1");
    expect(document.documentElement.dataset.faceHold).toBe("on");
  });

  it.each(["/", "/mapping", "/plan"])("leaves %s alone", (pathname) => {
    runThemeInit(pathname);
    expect(document.documentElement.dataset.faceHold).toBeUndefined();
  });

  it("leaves a visitor who has seen the pins on the faces", () => {
    localStorage.setItem(FIRST_PINS_SEEN_KEY, "1");
    runThemeInit("/map");
    expect(document.documentElement.dataset.faceHold).toBeUndefined();
  });

  it("leaves the native shell on the faces, whose document lives for days", () => {
    runThemeInit("/map", "", true);
    expect(document.documentElement.dataset.faceHold).toBeUndefined();
  });
});

describe("MapOpeningPreview", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    performance.clearMarks();
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(async () => {
    if (root) await act(() => root!.unmount());
    root = null;
    host.remove();
    // Let an unmount's deferred stand-down land here, not in the next test.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  async function mount(discs: OpeningPreviewDisc[] = [DISC], ground: OpeningGround | null = null) {
    root = createRoot(host);
    await act(() => root!.render(createElement(MapOpeningPreview, { discs, ground })));
  }

  it("ships the discs in the document, decorative, on the engine's camera", () => {
    const html = renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [DISC] }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain(`--map-preview-pitch:${MAP_OPENING_PREVIEW_CAMERA.pitch}deg`);
    expect(html).toContain("--x:-50px");
    expect(html).toContain("--y:30px");
    expect(html).toContain('elementtiming="map-first-price"');
    expect(html).toContain(">£5.20<");
  });

  it("draws the canvas's disc: neutral, 'from' over the figure in its own band's ink, no count", () => {
    const html = renderToStaticMarkup(
      createElement(MapOpeningPreview, { discs: [DISC, { ...DISC, id: 257, figureBand: 2 }] }),
    );
    expect(html).toContain(">from<");
    expect(html).toContain("--figure-ink:var(--price-band-cheap-ink)");
    expect(html).toContain("--figure-ink:var(--price-band-expensive-ink)");
    // The map drops a caption a neighbour is in the way of; the document cannot
    // know which, so it draws no count at all.
    expect(html).not.toContain(">93<");
    expect(html).not.toContain("pubs<");
  });

  it("renders nothing when the build found no discs", () => {
    expect(renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [] }))).toBe("");
  });

  function drawStreets() {
    performance.mark(BASEMAP_DRAWN_EVENT);
    window.dispatchEvent(new Event(BASEMAP_DRAWN_EVENT));
  }

  it("stands down when the map reveals its own pins over drawn streets", async () => {
    document.documentElement.dataset.mapPreview = "on";
    performance.mark(BASEMAP_DRAWN_EVENT);
    await mount();
    expect(document.documentElement.dataset.mapPreview).toBe("on");
    await act(() => {
      window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("stands down when the map says it cannot draw", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    await act(() => {
      window.dispatchEvent(new Event(MAP_OPENING_PREVIEW_RETRACT_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("stands down the moment the frame the map will draw is not this one", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    const moved: MapOpeningFrame = {
      features: [],
      camera: { ...MAP_OPENING_PREVIEW_CAMERA, center: [-0.09, 51.51] },
    };
    await act(() => {
      window.dispatchEvent(new CustomEvent(MAP_OPENING_FRAME_EVENT, { detail: moved }));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("holds while the map has not yet said anything that contradicts it", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    const empty: MapOpeningFrame = { features: [], camera: { ...MAP_OPENING_PREVIEW_CAMERA } };
    await act(() => {
      window.dispatchEvent(new CustomEvent(MAP_OPENING_FRAME_EVENT, { detail: empty }));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("on");
  });

  it("stands down at once if the map revealed before it hydrated", async () => {
    document.documentElement.dataset.mapPreview = "on";
    performance.mark(BASEMAP_DRAWN_EVENT);
    performance.mark(PINS_VISIBLE_EVENT);
    await mount();
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("never turns itself on for a visit the gate left off", async () => {
    await mount();
    await act(() => {
      window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBeUndefined();
  });

  it("after the reveal, holds until the loading frame over the canvas lifts", async () => {
    // The picture under the discs holds the canvas hidden while it shows, so
    // standing down while the loading frame still covers the canvas would put
    // that frame back on screen between the preview and the map.
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      performance.mark(BASEMAP_DRAWN_EVENT);
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(async () => {
        loading.remove();
        await Promise.resolve();
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
      expect(performance.getEntriesByName(MAP_OPENING_PREVIEW_DONE_MARK)).toHaveLength(1);
    } finally {
      loading.remove();
    }
  });

  it("hands off to priced pins over the drawn street image without declaring live tiles ready", async () => {
    document.documentElement.dataset.mapPreview = "on";
    const canvas = document.createElement("div");
    document.body.append(canvas);
    try {
      await mount();
      await act(() => { window.dispatchEvent(new Event(PINS_VISIBLE_EVENT)); });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(async () => { canvas.dataset.openingStreets = "drawn"; });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
      expect(performance.getEntriesByName(BASEMAP_DRAWN_EVENT)).toHaveLength(0);
    } finally {
      canvas.remove();
    }
  });

  it("after the reveal, holds until the streets in view are drawn", async () => {
    // The loading frame can lift while the street tiles are still arriving;
    // standing down then showed the engine's pins on bare paper.
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    await act(() => {
      window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("on");
    await act(() => drawStreets());
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("after the reveal, waits for no street tile once its prices have gone", async () => {
    // A picture without its discs is streets with no price on them, and the
    // map under it has its prices ready: holding it for the streets kept the
    // prices off screen for 2.5 to 3.5 s on every cold run.
    document.documentElement.dataset.mapPreview = "on";
    document.documentElement.dataset.mapPreviewDiscs = "off";
    await mount();
    await act(() => {
      window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("stops waiting for the streets the moment its prices go", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    await act(() => {
      window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("on");
    await act(async () => {
      document.documentElement.dataset.mapPreviewDiscs = "off";
      await Promise.resolve();
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("waits for both the lift and the streets, in either order", async () => {
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
      });
      await act(() => drawStreets());
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(async () => {
        loading.remove();
        await Promise.resolve();
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
    } finally {
      loading.remove();
    }
  });

  it("stands down after a ceiling when the streets never report", async () => {
    vi.useFakeTimers();
    try {
      document.documentElement.dataset.mapPreview = "on";
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
      });
      await act(() => {
        vi.advanceTimersByTime(2_999);
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });

  it("past the streets ceiling, still holds while the loading frame is up", async () => {
    // Standing down under the loading frame shows it on bare paper; a busy
    // phone took longer than the ceiling to lift it.
    vi.useFakeTimers();
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
      });
      await act(() => {
        vi.advanceTimersByTime(3_000);
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(async () => {
        loading.remove();
        await Promise.resolve();
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
    } finally {
      loading.remove();
      vi.useRealTimers();
    }
  });

  it("gives up at the backstop if the loading frame never lifts", async () => {
    vi.useFakeTimers();
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
      });
      await act(() => {
        vi.advanceTimersByTime(9_999);
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
    } finally {
      loading.remove();
      vi.useRealTimers();
    }
  });

  it("holds the document's map past the backstop while the app's map code downloads, until it fails", async () => {
    // The document's map reveals priced pins first. Standing down before the app's map mounted left a bare skeleton.
    vi.useFakeTimers();
    const skeleton = Object.assign(document.createElement("main"), { className: "mapSkeleton" });
    const failure = Object.assign(document.createElement("aside"), { className: "fairPintCard", role: "alert" });
    document.body.append(skeleton);
    try {
      Object.assign(document.documentElement.dataset, { mapPreview: "on", mapBoot: "pubs" });
      await mount();
      await act(() => window.dispatchEvent(new Event(PINS_VISIBLE_EVENT)));
      await act(() => vi.advanceTimersByTime(30_000));
      expect(document.documentElement.dataset.mapBoot).toBe("pubs");
      await act(async () => skeleton.after(failure));
      expect(document.documentElement.dataset.mapBoot).toBeUndefined();
    } finally {
      skeleton.remove();
      failure.remove();
      delete document.documentElement.dataset.mapBoot;
      vi.useRealTimers();
    }
  });

  it("turns with the arrival turn instead of standing down", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    try {
      await act(() => {
        window.dispatchEvent(new CustomEvent(MAP_OPENING_PREVIEW_TURN_EVENT, { detail: MAP_OPENING_PREVIEW_CAMERA.bearing + 2.5 }));
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      const discs = document.querySelector<HTMLElement>(".mapOpeningPreview");
      expect(discs?.style.getPropertyValue("--map-preview-bearing")).toBe("2.5deg");
      // Never on the root: that restyles the whole document on every frame of the turn.
      expect(document.documentElement.style.getPropertyValue("--map-preview-bearing")).toBe("");
    } finally {
      document.documentElement.style.removeProperty("--map-preview-bearing");
    }
  });

  it("on the largest phones, turns only as far as the picture still covers", async () => {
    const ground: OpeningGround = {
      rect: { x: -322, y: -848, width: 644, height: 1356 },
      light: "/landing/map-opening/london-light.webp",
      dark: "/landing/map-opening/london-dark.webp",
      wide: WIDE_PICTURE,
    };
    const size = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
    // The tallest phones the picture shows on, with the phone's padded camera.
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 393 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 852 });
    document.documentElement.dataset.mapPreview = "on";
    document.documentElement.dataset.mapGround = "on";
    try {
      await mount([DISC], ground);
      await act(() => {
        window.dispatchEvent(new CustomEvent(MAP_OPENING_PREVIEW_TURN_EVENT, { detail: MAP_OPENING_PREVIEW_CAMERA.bearing + 4 }));
      });
      // Held short of the full turn, and still the preview: no bare paper.
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      const layers = [".mapOpeningGround", ".mapOpeningPreview"].map((selector) =>
        document.querySelector<HTMLElement>(selector)?.style.getPropertyValue("--map-preview-bearing"),
      );
      expect(layers[0]).toBe(layers[1]);
      const held = parseFloat(layers[0] ?? "");
      expect(held).toBeGreaterThan(0);
      expect(held).toBeLessThan(4);
    } finally {
      delete document.documentElement.dataset.mapGround;
      document.documentElement.style.removeProperty("--map-preview-bearing");
      Object.defineProperty(window, "innerWidth", { configurable: true, value: size.innerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: size.innerHeight });
    }
  });

  it("does not carry an interrupted handoff into a return to the map", async () => {
    // The first map revealed its pins and drew its streets, then the reader
    // left /map while the loading frame was still up. The marks outlive the
    // page; the preview must not, or a return would hand over a frame no map
    // has drawn yet.
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      performance.mark(PINS_VISIBLE_EVENT);
      performance.mark(BASEMAP_DRAWN_EVENT);
      await mount();
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      await act(() => root!.unmount());
      root = null;
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      expect(document.documentElement.dataset.mapPreview).toBe("done");
      // The return mounts a new preview over the same retained marks.
      await mount();
      expect(document.documentElement.dataset.mapPreview).toBe("done");
      expect(performance.getEntriesByName(BASEMAP_DRAWN_EVENT)).toHaveLength(1);
    } finally {
      loading.remove();
    }
  });

  it("is not stood down by React's development double mount", async () => {
    document.documentElement.dataset.mapPreview = "on";
    root = createRoot(host);
    await act(() =>
      root!.render(createElement(StrictMode, null, createElement(MapOpeningPreview, { discs: [DISC] }))),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.documentElement.dataset.mapPreview).toBe("on");
  });

  it("keeps the picture but drops the discs when the map will draw other prices from the same camera", async () => {
    // A fuller venue index lands after the arrival turn: same camera, other
    // clusters. The discs are wrong now; the streets under them are not.
    const ground: OpeningGround = {
      rect: { x: -322, y: -848, width: 644, height: 1356 },
      light: "/landing/map-opening/london-light.webp",
      dark: "/landing/map-opening/london-dark.webp",
      wide: WIDE_PICTURE,
    };
    const otherPrices: MapOpeningFrame = {
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-0.12, 51.52] },
          properties: { clusterPrice: 3.1, bucket: 0 },
        },
      ],
      camera: { ...MAP_OPENING_PREVIEW_CAMERA, bearing: MAP_OPENING_PREVIEW_CAMERA.bearing + 4 },
    };
    document.documentElement.dataset.mapPreview = "on";
    document.documentElement.dataset.mapGround = "on";
    try {
      await mount([DISC], ground);
      await act(() => {
        window.dispatchEvent(new CustomEvent(MAP_OPENING_FRAME_EVENT, { detail: otherPrices }));
      });
      expect(document.documentElement.dataset.mapPreview).toBe("on");
      expect(document.documentElement.dataset.mapPreviewDiscs).toBe("off");
    } finally {
      delete document.documentElement.dataset.mapGround;
    }
  });

  it("stands down whole on other prices where no picture is shown", async () => {
    document.documentElement.dataset.mapPreview = "on";
    await mount();
    await act(() => {
      window.dispatchEvent(
        new CustomEvent(MAP_OPENING_FRAME_EVENT, {
          detail: {
            features: [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [-0.12, 51.52] },
                properties: { clusterPrice: 3.1, bucket: 0 },
              },
            ],
            camera: { ...MAP_OPENING_PREVIEW_CAMERA },
          } satisfies MapOpeningFrame,
        }),
      );
    });
    expect(document.documentElement.dataset.mapPreview).toBe("done");
  });

  it("still stands down at once when the camera moves before the loading frame lifts", async () => {
    const loading = document.createElement("div");
    loading.className = "mapLoading";
    document.body.append(loading);
    try {
      document.documentElement.dataset.mapPreview = "on";
      await mount();
      await act(() => {
        window.dispatchEvent(new Event(PINS_VISIBLE_EVENT));
        window.dispatchEvent(new Event(MAP_OPENING_PREVIEW_RETRACT_EVENT));
      });
      expect(document.documentElement.dataset.mapPreview).toBe("done");
    } finally {
      loading.remove();
    }
  });
});

describe("the opening basemap picture under the discs", () => {
  const GROUND: OpeningGround = {
    rect: { x: -322, y: -848, width: 644, height: 1356 },
    light: "/landing/map-opening/london-light.webp?v=abc",
    dark: "/landing/map-opening/london-dark.webp?v=def",
    wide: WIDE_PICTURE,
  };

  it("ships in the document, decorative, on the discs' own camera, behind them", () => {
    const html = renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [DISC], ground: GROUND }));
    expect(html.indexOf('class="mapOpeningGround"')).toBeGreaterThanOrEqual(0);
    // Before the discs' layer in the document, and a sibling of it rather than
    // a child of its 3-D context, so it can never cut through a disc.
    expect(html.indexOf('class="mapOpeningGround"')).toBeLessThan(html.indexOf('class="mapOpeningPreview"'));
    expect(html).toMatch(/class="mapOpeningGround" aria-hidden="true"/);
    expect(html).toContain(`--map-preview-pitch:${MAP_OPENING_PREVIEW_CAMERA.pitch}deg`);
    expect(html).toContain("--x:-322px");
    expect(html).toContain("--y:-848px");
    expect(html).toContain("--w:644px");
    expect(html).toContain("--h:1356px");
    // Both themes are named; the stylesheet asks for the one in use only.
    expect(html).toContain("london-light.webp?v=abc");
    expect(html).toContain("london-dark.webp?v=def");
    expect(html).not.toContain("<img");
  });

  it("is left out when the build has no picture for this camera", () => {
    const html = renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [DISC], ground: null }));
    expect(html).not.toContain("mapOpeningGround");
    expect(html).toContain('class="mapOpeningPreview"');
  });

  it("is left out with the discs when the build found no discs", () => {
    expect(renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [], ground: GROUND }))).toBe("");
  });
});
