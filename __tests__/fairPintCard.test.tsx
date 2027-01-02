// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { fairPence } from "@/lib/fairPintPricing";
import FairPintCard from "@/components/map/fairpint/FairPintCard";
import { suggestedCrawlsMayOpen } from "@/lib/budgetCardVisit";
import { FAIR_PINT_KEY, readFairPint, writeFairPint } from "@/lib/fairPint";
import { getMapLocationControlAvailable } from "@/lib/mapLocationPrompt";
import { appliedPintPriceCap, pintPriceCapsFor } from "@/lib/pintPriceCaps";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("updates the slider's spoken price after a keyboard change", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const counts = () => ({ phase: "ready" as const, count: 4 });
  const onCommit = vi.fn();
  try {
    act(() => root.render(
      <FairPintCard start={600} area="Soho" counts={counts} drawCounts={counts}
        located={false} locationOff={false} offline={false} onInput={() => {}}
        onCommit={onCommit} onLocation={() => {}} onRetry={() => {}} onDraw={() => {}} onClose={() => {}} />,
    ));
    const slider = host.querySelector('input[type="range"]')!;
    act(() => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }));
      slider.dispatchEvent(new KeyboardEvent("keyup", { key: "PageDown", bubbles: true }));
    });
    expect(onCommit).toHaveBeenCalledWith(550);
    expect(slider.getAttribute("aria-valuetext")).toBe("5 pounds and 50 pence, 4 pubs in this map area");
  } finally {
    act(() => root.unmount());
  }
});

it("counts as the visit's location question, so closing the card brings no second one and no crawls popup", () => {
  // A new visit, seven hours after any card the tests above have shown.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 7 * 60 * 60 * 1000 });
  sessionStorage.clear();
  history.replaceState(null, "", "/map");
  vi.stubGlobal("navigator", { geolocation: {} });
  const root = createRoot(document.createElement("div"));
  const counts = () => ({ phase: "ready" as const, count: 4 });
  try {
    expect(getMapLocationControlAvailable()).toBe(true);
    act(() => root.render(
      <FairPintCard start={600} area="Soho" counts={counts} drawCounts={counts}
        located={false} locationOff={false} offline={false} onInput={() => {}}
        onCommit={() => {}} onLocation={() => {}} onRetry={() => {}} onDraw={() => {}} onClose={() => {}} />,
    ));
    act(() => root.unmount());
    expect(getMapLocationControlAvailable()).toBe(false);
    expect(suggestedCrawlsMayOpen()).toBe(false);
    expect(sessionStorage.getItem("pubmax:citySuggestDismiss:v1")).not.toBeNull();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});

it("keeps a drag local, commits exact pence once on release, and abandons cancelled input", () => {
  localStorage.clear();
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  let releases = 0, pounds = 0;
  const props = { start: 550, area: "Soho", counts: () => ({ phase: "ready" as const, count: 4 }), drawCounts: () => ({ phase: "ready" as const, count: 4 }), located: false, locationOff: false, offline: false, onInput: () => {}, onCommit: (pence: number) => { releases++; writeFairPint(pence); pounds = appliedPintPriceCap(pence / 100); }, onLocation: () => {}, onRetry: () => {}, onDraw: () => {}, onClose: () => {} };
  act(() => root.render(createElement(FairPintCard, props)));
  const slider = host.querySelector("input")!;
  act(() => { slider.value = "530"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.querySelector("output")?.textContent).toBe("£5.30");
  expect(localStorage.getItem(FAIR_PINT_KEY)).toBeNull();
  act(() => slider.dispatchEvent(new Event("change", { bubbles: true })));
  expect(readFairPint()).toBe(530);
  expect(pounds).toBe(5.3);
  expect(pintPriceCapsFor(pounds).find((cap) => cap.kind === "custom")?.shortLabel).toBe("£5.30");
  act(() => slider.dispatchEvent(new Event("pointerup", { bubbles: true })));
  expect(releases).toBe(1);
  act(() => { slider.value = "600"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => slider.dispatchEvent(new Event("pointercancel", { bubbles: true })));
  expect(readFairPint()).toBe(530);
  expect(slider.value).toBe("530");
  act(() => root.unmount()); host.remove(); localStorage.clear();
});

async function locatedFlow(shell?: (flow: ReactElement) => ReactElement) {
  localStorage.clear();
  const shards = await import("@/lib/slimShards");
  const loader = shards.createSlimShardLoader("london");
  const listed = [500, "https://www.pint-prices.com/pub/listed", new Date(Date.now() - 86400000).toISOString()] as const;
  const rows = [
    { id: "near", name: "Near pub", cheapestPrice: 5, borough: "Islington", lat: 51.5258, lng: -0.0876, fairPint: listed },
    { id: "far", name: "Far pub", cheapestPrice: 5, borough: "Islington", lat: 51.5398, lng: -0.0876, fairPint: listed },
  ];
  // Every distinct box asked for, in order. A view and the draw area always
  // load. The rest are near reads: the margin round a view, or a tapped circle.
  const requested: string[] = [];
  const delivered: { west: number; east: number; south: number; north: number }[] = [];
  const bounds = { west: -0.1, east: -0.08, south: 51.52, north: 51.545 };
  const views = new Set([JSON.stringify(bounds)]);
  let drawKey: string | undefined;
  const nearRead = (key: string) => !views.has(key) && key !== drawKey;
  // `uncovered` fails the near reads that finish while it is set.
  const control = { uncovered: "none" as "none" | "near" | "edge", holdMargin: null as Promise<void> | null, drawFails: false, unstored: 0 };
  let handed = 0;
  const spy = vi.spyOn(shards, "createSlimShardLoader").mockReturnValue({
    ...loader,
    inBounds: async (box) => {
      const key = JSON.stringify(box);
      if (!requested.includes(key)) requested.push(key);
      await Promise.resolve();
      if (nearRead(key) && control.holdMargin) await control.holdMargin;
      // Rows are handed over here. A near read set to fail hands over nothing
      // round the dot; one set to fail at its far edge still does.
      if (!(nearRead(key) && control.uncovered === "near")) delivered.push(box);
      handed += 1;
      return rows;
    },
    deliveryCount: () => handed + control.unstored,
    rowsDelivered: (box) => delivered.some((held) =>
      held.west <= box.west && held.east >= box.east && held.south <= box.south && held.north >= box.north),
    coverageComplete: (box) => {
      // The draw area is the last box of the first pass of reads.
      if (requested.length > 0) drawKey ??= requested[requested.length - 1];
      const key = JSON.stringify(box);
      if (key === drawKey) return !control.drawFails;
      return !nearRead(key) || control.uncovered === "none";
    },
  });
  const mark = vi.spyOn(performance, "mark").mockImplementation(() => ({} as PerformanceMark));
  const asked = vi.fn();
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: asked } });
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const reader = { lat: 51.5257, lng: -0.0875, accuracyMeters: 20 };
  const host = document.createElement("div"), mounted = createRoot(host);
  document.body.append(host);
  const wrap = (flow: ReactElement) => shell ? shell(flow) : flow;
  return {
    asked, control, host, reader, requested,
    render: (readerPosition: typeof reader | null) => act(async () => {
      mounted.render(wrap(createElement(Flow, { priceReader: fairPence, mobile: true, cityId: "london", bounds, center: [-0.0875, 51.5257], readerPosition, onCommit: () => {}, onRoute: () => {} })));
    }),
    pan: (view: typeof bounds, readerPosition: typeof reader | null) => act(async () => {
      views.add(JSON.stringify(view));
      mounted.render(wrap(createElement(Flow, { priceReader: fairPence, mobile: true, cityId: "london", bounds: view, center: [-0.0875, 51.5257], readerPosition, onCommit: () => {}, onRoute: () => {} })));
    }),
    choice: () => [...host.querySelectorAll("button")].find((button) => /location|in view/i.test(button.textContent ?? ""))!,
    spoken: () => host.querySelector('[aria-live="polite"]')?.textContent,
    done: async () => {
      await vi.dynamicImportSettled();
      act(() => { mounted.unmount(); }); host.remove(); Reflect.deleteProperty(navigator, "geolocation"); mark.mockRestore(); spy.mockRestore(); localStorage.clear();
    },
  };
}

it("counts around a reader position the map already shows, from the same price files, and lets the reader switch back to the view", async () => {
  const { asked, host, reader, requested, render, choice, spoken, done } = await locatedFlow();

  // With no position, only the view and the draw area are read.
  await render(null);
  expect(host.textContent).toContain("2 pubs in this map area list a pint");
  expect(choice().textContent).toBe("Use my location");
  expect(requested).toHaveLength(2);

  // The dot arrives while the reader's focus is on the location choice. The
  // margin round the view is read once, and it does not depend on the fix.
  const held = choice();
  held.focus();
  await render(reader);
  const before = [...requested];
  expect(before).toHaveLength(3);
  expect(host.textContent).toContain("1 pub within 800 m lists a pint");
  expect(spoken()).toContain("1 pub within 800 m lists a pint");
  expect(choice()).toBe(held);
  expect(document.activeElement).toBe(held);
  expect(held.textContent).toBe("Count pubs in view");

  // A second fix a few metres on asks for no other price file.
  await render({ ...reader, lat: 51.5259 });
  expect(host.textContent).toContain("1 pub within 800 m lists a pint");
  expect(requested).toEqual(before);

  // The reader can go back to the view, and forward again without a new ask.
  await act(async () => choice().click());
  expect(host.textContent).toContain("2 pubs in this map area list a pint");
  expect(choice().textContent).toBe("Use my location");
  await act(async () => choice().click());
  expect(host.textContent).toContain("1 pub within 800 m lists a pint");
  expect(asked).not.toHaveBeenCalled();
  expect(requested).toEqual(before);

  // A dot off the map leaves the view's own answer and the ask.
  await render({ ...reader, lat: 53.8 });
  expect(host.textContent).toContain("2 pubs in this map area list a pint");
  expect(choice().textContent).toBe("Use my location");
  expect(requested).toEqual(before);
  await done();
});

it("keeps the view's count for a coarse fix on screen until the reader asks", async () => {
  const { asked, host, reader, requested, render, choice, done } = await locatedFlow();
  const coarse = { ...reader, accuracyMeters: 2000 };
  await render(coarse);
  expect(host.textContent).toContain("2 pubs in this map area list a pint");
  expect(choice().textContent).toBe("Use my location");
  expect(requested).toHaveLength(2);

  // A tap asks the browser once. A second coarse answer still counts nothing.
  asked.mockImplementation((resolve: PositionCallback) => resolve({ coords: { latitude: reader.lat, longitude: reader.lng, accuracy: 2500 } } as GeolocationPosition));
  await act(async () => choice().click());
  expect(asked).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("2 pubs in this map area list a pint");
  expect(choice().textContent).toBe("Use my location");

  // A fine answer counts.
  asked.mockImplementation((resolve: PositionCallback) => resolve({ coords: { latitude: reader.lat, longitude: reader.lng, accuracy: 15 } } as GeolocationPosition));
  await act(async () => choice().click());
  expect(asked).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("1 pub within 800 m lists a pint");
  expect(choice().textContent).toBe("Count pubs in view");
  await done();
});

it("counts round the dot from the real shard loader only once every file round it is in", async () => {
  localStorage.clear();
  const listed = [500, "https://www.pint-prices.com/pub/listed", new Date(Date.now() - 86400000).toISOString()] as const;
  const row = (id: string, lat: number, lng: number) => ({ id, name: id, cheapestPrice: 5, borough: "Islington", lat, lng, fairPint: listed });
  // The view reads only the core cell. The dot stands at the view's east
  // edge, so its 800 m reach into a cell that only the margin read loads.
  const bodies: Record<string, unknown> = {
    "/data/venues_slim.manifest.json": {
      version: 2,
      shards: [
        { id: "core", core: true, url: "/data/venues_slim.core.json", count: 1, bbox: [-0.2, 51.45, -0.0801, 51.6] },
        { id: "east", core: false, url: "/data/venues_slim.cell.east.json", count: 1, bbox: [-0.0799, 51.45, 0, 51.6] },
      ],
    },
    "/data/venues_slim.core.json": [row("inside", 51.5258, -0.0806)],
    "/data/venues_slim.cell.east.json": [row("beyond", 51.5257, -0.075)],
  };
  let release!: () => void;
  const eastHeld = new Promise<void>((resolve) => { release = resolve; });
  const fetched: string[] = [];
  const fetchStub = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input), "https://pubmaxxing.test").pathname;
    fetched.push(path);
    if (path === "/data/venues_slim.cell.east.json") await eastHeld;
    return path in bodies ? new Response(JSON.stringify(bodies[path])) : new Response("", { status: 404 });
  });
  const mark = vi.spyOn(performance, "mark").mockImplementation(() => ({} as PerformanceMark));
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const host = document.createElement("div"), mounted = createRoot(host);
  const bounds = { west: -0.1, east: -0.08, south: 51.52, north: 51.545 };
  const flow = (readerPosition: { lat: number; lng: number; accuracyMeters: number } | null) =>
    createElement(Flow, { priceReader: fairPence, mobile: true, cityId: "london", bounds, center: [-0.0875, 51.5257], readerPosition, onCommit: () => {}, onRoute: () => {} });

  await act(async () => mounted.render(flow(null)));
  expect(host.textContent).toContain("1 pub in this map area lists a pint");

  await act(async () => mounted.render(flow({ lat: 51.5257, lng: -0.0805, accuracyMeters: 20 })));
  expect(fetched).toContain("/data/venues_slim.cell.east.json");
  expect(host.textContent).not.toContain("within 800 m");

  await act(async () => { release(); });
  expect(host.textContent).toContain("2 pubs within 800 m list a pint");
  await vi.dynamicImportSettled();
  act(() => { mounted.unmount(); }); mark.mockRestore(); fetchStub.mockRestore(); localStorage.clear();
});

it.each([
  { recovery: "map", when: "the map's pub list answers again" },
  { recovery: "online", when: "the browser comes back online" },
] as const)("reads its failed prices again on its own when $when", async ({ recovery }) => {
  localStorage.clear();
  const listed = [500, "https://www.pint-prices.com/pub/listed", new Date(Date.now() - 86400000).toISOString()] as const;
  const bodies: Record<string, unknown> = {
    "/data/venues_slim.manifest.json": {
      version: 2,
      shards: [{ id: "core", core: true, url: "/data/venues_slim.core.json", count: 1, bbox: [-0.2, 51.45, 0, 51.6] }],
    },
    "/data/venues_slim.core.json": [{ id: "listed", name: "Listed pub", cheapestPrice: 5, borough: "Islington", lat: 51.53, lng: -0.09, fairPint: listed }],
  };
  let blocked = true;
  const fetchStub = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (blocked) throw new TypeError("Failed to fetch");
    const path = new URL(String(input), "https://pubmaxxing.test").pathname;
    return path in bodies ? new Response(JSON.stringify(bodies[path])) : new Response("", { status: 404 });
  });
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const mark = vi.spyOn(performance, "mark").mockImplementation(() => ({} as PerformanceMark));
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const host = document.createElement("div"), mounted = createRoot(host);
  const flow = (venueDataReady: boolean) =>
    createElement(Flow, { priceReader: fairPence, mobile: true, cityId: "london", bounds: { west: -0.1, east: -0.08, south: 51.52, north: 51.545 }, center: [-0.09, 51.53], venueDataReady, onCommit: () => {}, onRoute: () => {} });
  try {
    await act(async () => mounted.render(flow(false)));
    expect(host.textContent).toContain("Couldn't load prices. Try again.");
    if (recovery === "map") {
      blocked = false;
      await act(async () => mounted.render(flow(true)));
    } else {
      onLine.mockReturnValue(false);
      await act(async () => { window.dispatchEvent(new Event("offline")); });
      blocked = false;
      onLine.mockReturnValue(true);
      await act(async () => { window.dispatchEvent(new Event("online")); });
    }
    expect(host.textContent).toContain("1 pub in this map area lists a pint");
    await vi.dynamicImportSettled();
  } finally {
    act(() => { mounted.unmount(); }); mark.mockRestore(); onLine.mockRestore(); fetchStub.mockRestore(); localStorage.clear();
  }
});

it("keeps the in-view count beside a draw-area failure, names it on the button's reason, and clears on retry", async () => {
  const { control, host, render, spoken, done } = await locatedFlow();
  control.drawFails = true;
  await render(null);
  // The view's own count is a complete answer and stays on the card; the
  // draw read's failure is named where it lands, on the Draw button.
  expect(host.querySelector(".fairPintCount")?.textContent).toBe("2 pubs in this map area list a pint at £5.50 or less.");
  expect(host.querySelector(".fairPintReason")?.textContent).toContain("Couldn't load prices in");
  // A card with no position still speaks its first answer once it lands.
  expect(spoken()).toContain("2 pubs in this map area list a pint");
  control.drawFails = false;
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click());
  expect(host.querySelector(".fairPintReason")?.textContent ?? "").not.toContain("Couldn't load prices");
  await done();
});

it("starts the deferred planner on Draw and permits retry after refusal", async () => {
  localStorage.clear();
  const shards = await import("@/lib/slimShards");
  const loader = shards.createSlimShardLoader("london");
  const rows = ["one", "two", "three"].map((id) => ({
    id, name: id, cheapestPrice: 5, borough: "Westminster", lat: 51.513, lng: -0.13,
    fairPint: [500, "https://www.pint-prices.com/pub/listed", new Date().toISOString()] as const,
  }));
  const factory = vi.spyOn(shards, "createSlimShardLoader").mockReturnValue({
    ...loader, inBounds: async () => rows, coverageComplete: () => true,
  });
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: { message: "Planner unavailable." } }, { status: 503 }),
  );
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const host = document.createElement("div"), root = createRoot(host);
  const draw = () => [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Plan a night in"))!;
  try {
    await act(async () => root.render(<Flow priceReader={fairPence} mobile cityId="london" bounds={{ west: -0.14, east: -0.12, south: 51.50, north: 51.52 }} center={[-0.13, 51.513]} onCommit={() => {}} onRoute={() => {}} />));
    expect(draw().disabled).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    const slider = host.querySelector("input")!;
    act(() => { slider.value = "530"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { draw().click(); await vi.dynamicImportSettled(); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({
      cityId: "london", query: "maximum £5.30 per pint", context: { stopCount: 3 },
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Planner unavailable.");
    expect(host.querySelector("output")?.textContent).toBe("£5.30");
    expect(draw().disabled).toBe(false);
    await act(async () => { draw().click(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount()); factory.mockRestore(); fetcher.mockRestore(); localStorage.clear();
  }
});

it.each(["pan", "retry"])("keeps loaded prices and draw readiness after %s", async (scenario) => {
  const shards = await import("@/lib/slimShards");
  const { offlineCache } = await import("@/lib/offlineCache");
  const loader = shards.createSlimShardLoader("london", { bypassInFlight: true });
  const factory = vi.spyOn(shards, "createSlimShardLoader").mockReturnValue(loader);
  const cached = vi.spyOn(offlineCache, "get").mockResolvedValue(null);
  const mirror = vi.spyOn(offlineCache, "set").mockResolvedValue(true);
  let manifestReads = 0, cellReads = 0;
  let finishCell!: (response: Response) => void;
  const cell = new Promise<Response>((resolve) => { finishCell = resolve; });
  const rows = [1, 2, 3].map((id) => ({
    id: `soho-${id}`, name: `Listed pub ${id}`, cheapestPrice: 5, borough: "Westminster",
    lat: 51.514, lng: -0.13,
    fairPint: [500, "https://www.pint-prices.com/pub/listed", new Date(Date.now() - 86400000).toISOString()],
  }));
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input).split("?")[0];
    if (path === "/data/venues_slim.manifest.json") {
      manifestReads++;
      if (scenario === "retry" && manifestReads === 1) throw new Error("No connection");
      return Response.json({
        version: 2, grid: { originLat: 0, originLon: 0, latStep: 1, lonStep: 1 },
        shards: [
          { id: "soho", core: true, url: "/data/fair-pint-soho.json", count: 3, bbox: [-0.14, 51.50, -0.12, 51.52] },
          { id: "north", core: false, url: "/data/fair-pint-north.json", count: 0, bbox: [-0.14, 51.64, -0.12, 51.67] },
        ],
      });
    }
    if (path === "/data/fair-pint-soho.json") { cellReads++; return cell; }
    if (path === "/data/fair-pint-north.json") return Response.json([]);
    throw new Error(`Unexpected request: ${path}`);
  });
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const host = document.createElement("div"), root = createRoot(host);
  const mark = vi.spyOn(performance, "mark").mockImplementation(() => ({} as PerformanceMark));
  const props = {
    priceReader: fairPence, mobile: true, cityId: "london" as const, center: [-0.13, 51.514] as [number, number],
    bounds: { west: -0.135, east: -0.125, south: 51.51, north: 51.518 },
    onCommit: () => {}, onRoute: () => {},
  };
  const draw = () => [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Plan a night in"))!;
  localStorage.clear(); writeFairPint(550);
  try {
    await act(async () => root.render(createElement(Flow, props)));
    if (scenario === "pan") {
      expect(host.textContent).toContain("Loading prices");
      const north = { ...props, bounds: { west: -0.135, east: -0.125, south: 51.65, north: 51.66 }, center: [-0.13, 51.655] as [number, number] };
      await act(async () => root.render(createElement(Flow, north)));
      expect(host.textContent).toContain("No pubs in this map area");
      await act(async () => finishCell(Response.json(rows)));
      expect(host.textContent).toContain("No pubs in this map area");
      expect(draw().disabled).toBe(true);
      await act(async () => root.render(createElement(Flow, props)));
    } else {
      expect(host.textContent).toContain("Couldn't load prices. Try again.");
      expect(draw().disabled).toBe(true);
      const slider = host.querySelector("input")!;
      act(() => { slider.value = "530"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
      act(() => slider.dispatchEvent(new Event("change", { bubbles: true })));
      await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click());
      await act(async () => finishCell(Response.json(rows)));
      expect(host.querySelector("output")?.textContent).toBe("£5.30");
      expect(readFairPint()).toBe(530);
    }
    expect(host.textContent).toContain("3 pubs in this map area list a pint");
    expect(draw().disabled).toBe(false);
    expect(cellReads).toBe(1);
    expect(manifestReads).toBe(scenario === "pan" ? 1 : 2);
  } finally {
    await act(async () => { finishCell(Response.json(rows)); root.unmount(); });
    await vi.dynamicImportSettled();
    mark.mockRestore(); fetch.mockRestore(); factory.mockRestore(); cached.mockRestore(); mirror.mockRestore();
    localStorage.clear();
  }
});
it.each([
  { search: "", early: false, pence: 700, fade: false },
  { search: "?max=4.5", early: false, pence: 450, fade: true },
  { search: "?max=4.5", early: true, pence: 450, fade: true },
  { search: "?max=6.25", early: false, pence: 600, fade: true },
  { search: "?max=6.25", early: true, pence: 600, fade: true },
  { search: "?max=5.75", early: false, pence: 600, fade: true },
])("keeps the arrival cap through hydration ($search, early: $early)", async ({ search, early, pence, fade }) => {
  const { default: Flow } = await import("@/components/map/fairpint/FairPintFlow");
  const { FairPintHost } = await import("@/components/map/fairpint/FairPintHost");
  const { fairPintSession, setFairPintSession, clearEarlyFairPint } = await import("@/lib/fairPint");
  const shards = await import("@/lib/slimShards");
  const loader = shards.createSlimShardLoader("london");
  const load = vi.spyOn(shards, "createSlimShardLoader").mockReturnValue({ ...loader, inBounds: () => new Promise<never>(() => {}) });
  const host = document.createElement("div"), root = createRoot(host);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("requestIdleCallback", () => 1);
  vi.stubGlobal("cancelIdleCallback", () => {});
  localStorage.clear(); writeFairPint(700);
  history.replaceState(null, "", `/map${search}`);
  setFairPintSession(false);
  if (early) window.__pubmaxEarlyFairPint = { pence, releases: 0 };
  try {
    if (early) {
      await act(async () => root.render(<FairPintHost priceReader={fairPence} cityId="london">{null}</FairPintHost>));
      expect(fairPintSession()).toMatchObject({ active: true, pence, fade: true });
    }
    await act(async () => root.render(<Flow priceReader={fairPence} mobile cityId="london" bounds={{ west: -0.14, east: -0.12, south: 51.50, north: 51.52 }} center={[-0.13, 51.513]} onCommit={() => {}} onRoute={() => {}} />));
    expect(host.querySelector<HTMLInputElement>('input[type="range"]')?.value).toBe(String(pence));
    expect(fairPintSession()).toMatchObject({ active: true, pence, fade });
  } finally {
    act(() => root.unmount());
    clearEarlyFairPint(); setFairPintSession(false);
    load.mockRestore(); vi.unstubAllGlobals(); localStorage.clear();
    history.replaceState(null, "", "/map");
  }
});

it.each(["/map", "/map/manchester"])("expires map-use dismissal after 30 days without a fair-pint card (%s)", async (path) => {
  vi.resetModules();
  const { dismissMapFirstVisitArrivalOnMapUse, hasDismissedMapFirstVisitArrival, MAP_FIRST_VISIT_ARRIVAL_KEY } = await import("@/lib/mapFirstVisitArrival");
  const { clearEarlyFairPint, setFairPintSession } = await import("@/lib/fairPint");
  const answeredAt = Date.UTC(2026, 10, 21);
  localStorage.clear(); clearEarlyFairPint(); setFairPintSession(false);
  history.replaceState(null, "", path);
  vi.useFakeTimers(); vi.setSystemTime(answeredAt);
  try {
    dismissMapFirstVisitArrivalOnMapUse();
    expect(localStorage.getItem(MAP_FIRST_VISIT_ARRIVAL_KEY)).toBe(`dismissed:${answeredAt}`);
    expect(hasDismissedMapFirstVisitArrival()).toBe(true);
    vi.setSystemTime(answeredAt + 30 * 24 * 60 * 60 * 1000);
    expect(hasDismissedMapFirstVisitArrival()).toBe(false);
  } finally {
    vi.useRealTimers(); localStorage.clear();
    history.replaceState(null, "", "/map");
  }
});

it.each(["/map", "/map?utm_source=group-chat", "/map/london?utm_source=group-chat", "/map?max=5.3"])("keeps an early HTML gesture until the live flow takes ownership (%s)", async (path) => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  const { bootFairPintCard, fairPintValueText, takeEarlyFairPint, validFairPint, FAIR_PINT_INTENT_PARAMS, FAIR_PINT_PATH_PATTERN, fairPintArrivalPence } = await import("@/lib/fairPint");
  const { searchHasArrivalParam } = await import("@/lib/mapArrivalParams");
  const { BUDGET_CHOICES, BUDGET_KEY, budgetCeiling, writeBudgetChoice } = await import("@/lib/onboardingFlow");
  const { MAP_FIRST_VISIT_ARRIVAL_KEY } = await import("@/lib/mapFirstVisitArrival");
  localStorage.clear(); history.replaceState(null, "", path); writeBudgetChoice("seven");
  const host = document.createElement("aside"); host.dataset.fairPrelude = "true"; host.hidden = true;
  host.innerHTML = '<output></output><input type="range" min="200" max="800" step="10"><button aria-label="Close"></button>';
  document.body.append(host);
  bootFairPintCard({ priceKey: FAIR_PINT_KEY, budgetKey: BUDGET_KEY, dismissalKey: MAP_FIRST_VISIT_ARRIVAL_KEY, changeEvent: "pubmax:map-first-visit-arrival",
    pathPattern: FAIR_PINT_PATH_PATTERN, intentKeys: FAIR_PINT_INTENT_PARAMS, budgets: Object.fromEntries(BUDGET_CHOICES.map(({ id }) => [id, Math.round((budgetCeiling(id) ?? 8) * 100)])) }, validFairPint, searchHasArrivalParam, fairPintValueText, fairPintArrivalPence, appliedPintPriceCap);
  const slider = host.querySelector("input")!;
  expect(host.hidden).toBe(false); expect(slider.value).toBe(path.includes("max=") ? "530" : "700");
  expect(slider.getAttribute("aria-valuetext")).toBe(path.includes("max=") ? "5 pounds and 30 pence, loading prices" : "7 pounds, loading prices");
  slider.value = "530"; slider.dispatchEvent(new Event("input"));
  expect(host.querySelector("output")?.textContent).toBe("£5.30");
  expect(slider.getAttribute("aria-valuetext")).toBe("5 pounds and 30 pence, loading prices");
  expect(takeEarlyFairPint()).toBeNull();
  expect(localStorage.getItem(FAIR_PINT_KEY)).toBeNull();
  slider.dispatchEvent(new Event("change"));
  expect(readFairPint()).toBe(530);
  const handoff = takeEarlyFairPint(); expect(handoff).toMatchObject({ pence: 530, releases: 1 });
  expect(takeEarlyFairPint()).toBeNull(); host.remove(); localStorage.clear(); vi.unstubAllEnvs();
});
it.each([
  { storageFails: false, beforeHost: false },
  { storageFails: true, beforeHost: false },
  { storageFails: false, beforeHost: true },
  { storageFails: true, beforeHost: true },
])("keeps map dismissal closed across idle hydration ($storageFails, $beforeHost)", async ({ storageFails, beforeHost }) => {
  vi.resetModules();
  const { FairPintHost } = await import("@/components/map/fairpint/FairPintHost");
  const { dismissMapFirstVisitArrivalOnMapUse, hasDismissedMapFirstVisitArrival, MAP_FIRST_VISIT_ARRIVAL_KEY } = await import("@/lib/mapFirstVisitArrival");
  const { fairPintActive, clearEarlyFairPint } = await import("@/lib/fairPint");
  localStorage.clear();
  history.replaceState(null, "", "/map");
  let hydrate: IdleRequestCallback = () => {};
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => { hydrate = callback; return 1; });
  vi.stubGlobal("cancelIdleCallback", () => {});
  const write = vi.spyOn(Storage.prototype, "setItem");
  if (storageFails) write.mockImplementation(() => { throw new Error("Storage full"); });
  window.__pubmaxEarlyFairPint = { pence: 550, releases: 0 };
  const prelude = document.createElement("aside");
  prelude.dataset.fairPrelude = "";
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(prelude, host);
  try {
    if (beforeHost) dismissMapFirstVisitArrivalOnMapUse();
    await act(async () => root.render(
      <FairPintHost priceReader={fairPence} cityId="london">
        <button onClick={dismissMapFirstVisitArrivalOnMapUse}>Open a pub</button>
      </FairPintHost>,
    ));
    expect(fairPintActive()).toBe(!beforeHost);
    if (!beforeHost) act(() => host.querySelector("button")!.click());
    expect(prelude.hidden).toBe(true);
    expect(window.__pubmaxEarlyFairPint).toBeUndefined();
    expect(fairPintActive()).toBe(false);
    expect(hasDismissedMapFirstVisitArrival()).toBe(true);
    dismissMapFirstVisitArrivalOnMapUse();
    if (!storageFails) {
      expect(localStorage.getItem(MAP_FIRST_VISIT_ARRIVAL_KEY)).toBe("dismissed");
      expect(hasDismissedMapFirstVisitArrival(localStorage, Date.now() + 31 * 24 * 60 * 60 * 1000)).toBe(true);
    }
    await act(async () => hydrate({ didTimeout: false, timeRemaining: () => 50 }));
    expect(host.querySelector("input")).toBeNull();
    expect(fairPintActive()).toBe(false);
  } finally {
    act(() => root.unmount());
    clearEarlyFairPint();
    prelude.remove(); host.remove();
    write.mockRestore(); vi.unstubAllGlobals(); localStorage.clear();
  }
});

it("authorises the early card script with the dynamic document nonce", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: Prelude } = await import("@/components/map/fairpint/FairPintPrelude");
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<Prelude area="Soho" nonce="request-nonce" />);
  expect(host.querySelector("script")?.nonce).toBe("request-nonce");
});

it.each(["release", "cancel", "close"])("waits for an early drag before loading the map, then continues on %s", async (ending) => {
  const { waitForFairPintRelease } = await import("@/components/map/fairpint/FairPintBridge");
  const { MAP_FIRST_VISIT_ARRIVAL_CHANGE_EVENT } = await import("@/lib/mapFirstVisitArrivalGate");
  const early = { pence: 530, releases: 0, dragging: true, closed: false };
  window.__pubmaxEarlyFairPint = early;
  let loads = 0;
  const loading = waitForFairPintRelease().then(() => { loads++; });
  try {
    await Promise.resolve();
    expect(loads).toBe(0);
    if (ending === "close") early.closed = true;
    else early.dragging = false;
    window.dispatchEvent(new Event(MAP_FIRST_VISIT_ARRIVAL_CHANGE_EVENT));
    await Promise.resolve();
    expect(loads).toBe(1);
  } finally {
    early.dragging = false;
    window.dispatchEvent(new Event(MAP_FIRST_VISIT_ARRIVAL_CHANGE_EVENT));
    await loading;
    delete window.__pubmaxEarlyFairPint;
  }
});
