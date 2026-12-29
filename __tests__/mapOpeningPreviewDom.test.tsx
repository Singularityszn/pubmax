// @vitest-environment jsdom
import { LAST_MAP_PICTURE_KEY, saveLastMapPicture, type LastMapPicture } from "@/lib/lastMapPicture";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapOpeningPreview from "@/components/map/MapOpeningPreview";
import {
  MAP_OPENING_FRAME_EVENT,
  MAP_OPENING_PREVIEW_CAMERA,
  openingCameraFor,
  type MapOpeningFrame,
  type OpeningCameraPose,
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
    ["a tagged link", "/map", "?utm_source=poster&utm_medium=poster&fbclid=x"],
    ["a tagged London link", "/map/london", "?gclid=x"],
  ])("turns the preview on for a cold first visit to %s", (_label, pathname, search) => {
    runThemeInit(pathname, search);
    expect(document.documentElement.dataset.mapPreview).toBe("on");
  });

  it.each([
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

    it("turns the preview on for a phone whose map opens on London again from a tagged link", () => {
      leave();
      runThemeInit("/map", "?utm_source=x");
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

      it("loads it on a desktop that opens on London again from a tagged link", () => {
        leave();
        keep();
        expect(runThemeInit("/map", "?utm_source=x&ttclid=y")).toHaveProperty("__pubmaxLastMap.bearing", 0);
        expect(document.documentElement.dataset.mapPreview).toBeUndefined();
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

  it("shows another city's prices only when that city's document asks, and only on a first visit", () => {
    const ask = (page: object) => (page as { __pubmaxOpenCityPreview: () => void }).__pubmaxOpenCityPreview();
    delete document.documentElement.dataset.mapGround;
    const first = runThemeInit("/map/manchester", "?utm_source=poster");
    expect(document.documentElement.dataset.mapPreview).toBeUndefined();
    ask(first);
    expect(document.documentElement.dataset.mapPreview).toBe("on");
    expect(document.documentElement.dataset.mapGround).toBeUndefined();

    delete document.documentElement.dataset.mapPreview;
    localStorage.setItem(FIRST_PINS_SEEN_KEY, "1");
    ask(runThemeInit("/map/manchester"));
    expect(document.documentElement.dataset.mapPreview).toBeUndefined();
  });
});

describe("the early search gate in public/theme-init.js", () => {
  it.each([
    ["/map", "?igsh=x&msclkid=y", undefined],
    ["/map", "?sel=venue-1&utm_source=x", "off"],
  ])("on %s%s the mark is %s", (pathname, search, mark) => {
    runThemeInit(pathname, search);
    expect(document.documentElement.dataset.mapSearch).toBe(mark);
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

  async function mount(discs: OpeningPreviewDisc[] = [DISC], ground: OpeningGround | null = null, camera?: OpeningCameraPose) {
    root = createRoot(host);
    await act(() => root!.render(createElement(MapOpeningPreview, { discs, ground, camera })));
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

  it("holds for a frame drawn from its own city's camera", async () => {
    const camera = openingCameraFor("manchester");
    document.documentElement.dataset.mapPreview = "on";
    await mount([DISC], null, camera);
    await act(() => {
      window.dispatchEvent(new CustomEvent(MAP_OPENING_FRAME_EVENT, { detail: { features: [], camera } }));
    });
    expect(document.documentElement.dataset.mapPreview).toBe("on");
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
});
