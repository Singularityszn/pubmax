// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NearbyOrigin } from "@/lib/nearbyPints";
import type { SlimVenue } from "@/lib/venuesSlim";

const venues = vi.hoisted((): SlimVenue[] => [{
  id: "crown", name: "The Crown", lat: 51.51, lng: -0.13,
  borough: "Westminster", cheapestPrice: 4.5, measure: "pint",
  priceSource: "Pub menu", priceObservedAt: "2026-11-30",
}]);

const renderer = vi.hoisted(() => {
  const maps: FakeMap[] = [];
  class FakeMap {
    events = new Map<string, Set<() => void>>();
    removed = false;
    point: NearbyOrigin;
    container: HTMLElement;

    constructor({ container, center }: { container: HTMLElement; center: [number, number] }) {
      this.container = container;
      this.point = { lng: center[0], lat: center[1] };
      maps.push(this);
    }
    on(event: string, callback: () => void) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(callback);
    }
    off(event: string, callback: () => void) { this.events.get(event)?.delete(callback); }
    emit(event: string) { this.events.get(event)?.forEach((callback) => callback()); }
    panTo(point: NearbyOrigin) { this.point = point; this.emit("dragend"); this.emit("moveend"); }
    getCenter() { return { wrap: () => this.point }; }
    getContainer() { return this.container; }
    jumpTo({ center }: { center: [number, number] }) { this.point = { lng: center[0], lat: center[1] }; }
    fitBounds() {}
    project() { return { x: 100, y: 100 }; }
    isStyleLoaded() { return true; }
    queryRenderedFeatures() { return []; }
    setStyle() {}
    remove() { this.removed = true; this.events.clear(); }
  }
  return { maps, Map: FakeMap };
});

vi.mock("maplibre-gl", () => ({
  Map: renderer.Map,
  LngLatBounds: class { extend() { return this; } },
  Marker: class {
    element: HTMLElement;
    constructor({ element }: { element: HTMLElement }) { this.element = element; }
    setLngLat() { return this; }
    getLngLat() { return { lng: -0.13, lat: 51.51 }; }
    addTo(map: InstanceType<typeof renderer.Map>) { map.container.append(this.element); return this; }
    remove() { this.element.remove(); }
  },
  setWorkerUrl: () => {},
}));
vi.mock("next/dynamic", async () => ({ default: (await import("next/dist/shared/lib/app-dynamic")).default }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/nearby", useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/YouAvatarLink", () => ({ default: () => <a href="/you">You</a> }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: null, loading: false, getCurrentUserId: () => null }),
}));
const loadIndex = vi.hoisted(() => vi.fn(async () => ({ status: "ready" as const, rows: venues })));
vi.mock("@/lib/venuesSlim", () => ({
  loadNearbyPricedVenues: loadIndex,
}));

import Nearby from "@/components/nearme/Nearby";
import { nearbyPints } from "@/lib/nearbyPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  localStorage.clear();
  window.history.replaceState(null, "", "/nearby");
  renderer.maps.length = 0;
  loadIndex.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(name: string) {
  const found = Array.from(host.querySelectorAll("button")).find((element) => (element.getAttribute("aria-label") ?? element.textContent) === name);
  expect(found, name).toBeDefined();
  return found!;
}

async function click(name: string) {
  expect(button(name).disabled).toBe(false);
  await act(async () => {
    button(name).click();
    await vi.dynamicImportSettled();
  });
}

function mapRegion() {
  return host.querySelector<HTMLElement>('[aria-label="Map of listed pint prices"]');
}

async function render(initial = true) {
  await act(async () => root.render(<Nearby initialRows={initial ? nearbyPints(venues, { lat: 51.51, lng: -0.13 }) : []} />));
}

it("offers the London pint rankings only while browsing London", async () => {
  await render();
  const city = host.querySelector<HTMLSelectElement>('select[aria-label="City"]')!;
  const rankingsLink = () => host.querySelector('main a[href="/pint-index"]');

  expect(rankingsLink()).not.toBeNull();
  for (const id of ["manchester", "llandudno", "london"]) {
    await act(async () => {
      city.value = id;
      city.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(Boolean(rankingsLink())).toBe(id === "london");
  }
});

it.each(["selected", "restored"])("widens a %s price cap before rendering the list and map", async (mode) => {
  const fullIndex: SlimVenue[] = [
    { ...venues[0]!, id: "near", name: "Nearby Six", lat: 51.5129, cheapestPrice: 6 },
    { ...venues[0]!, id: "far", name: "Farther Four", lat: 51.5264, cheapestPrice: 4 },
  ];
  const pending = Promise.withResolvers<{ status: "ready"; rows: SlimVenue[] }>();
  loadIndex.mockImplementationOnce(() => pending.promise);
  if (mode === "restored") window.history.replaceState({ pubmaxNearbyFilters: "price=5" }, "");

  await act(async () => root.render(<Nearby initialRows={nearbyPints(fullIndex, CENTRAL_PATCH)} />));
  if (mode === "selected") {
    expect(loadIndex).not.toHaveBeenCalled();
    const list = host.querySelector('[aria-label="Listed pint prices"]')!;
    expect(list.textContent).toContain("Nearby Six");
    expect(list.textContent).not.toContain("Farther Four");
    await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('[aria-label="Price"]')!;
      select.value = "5";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  expect(host.textContent).toContain("Loading prices…");
  expect(host.querySelector('[aria-label="Listed pint prices"]')?.querySelectorAll("a")).toHaveLength(0);
  await act(async () => pending.resolve({ status: "ready", rows: fullIndex }));
  const list = host.querySelector('[aria-label="Listed pint prices"]')!;
  expect(list.textContent).toContain("Farther Four");
  expect(list.textContent).toContain("£4.00");
  expect(list.textContent).not.toContain("Nearby Six");
  expect(list.querySelectorAll("a")).toHaveLength(1);
  expect(host.textContent).not.toContain("Loading prices…");

  await click("View map");
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(1);
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.00");
  expect(mapRegion()?.querySelector("a")?.getAttribute("aria-label")).toContain("Farther Four");
  await click("View list");
  expect(host.querySelector('[aria-label="Listed pint prices"]')?.textContent).toContain("Farther Four");
});

it("discards an unsearched pan when reopening the map at the listed prices", async () => {
  await render();
  await click("View map");
  const map = renderer.maps.at(-1)!;
  await act(async () => map.panTo({ lat: 51.7, lng: -0.13 }));
  expect(button("Search here").disabled).toBe(false);

  await click("View list");
  await click("View map");
  const reopened = renderer.maps.at(-1)!;
  expect(map.removed).toBe(true);
  expect(reopened.getCenter().wrap()).toEqual({ lat: 51.51, lng: -0.13 });
  expect(host.textContent).not.toContain("Search here");

  await act(async () => reopened.panTo({ lat: 51.51, lng: -0.13 }));
  await click("Search here");
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
  expect(host.textContent).not.toContain("No prices here yet");
});

it.each(["momentum", "zoom", "keyboard"])("searches the live camera after %s movement", async (movement) => {
  await render();
  await click("View map");
  const map = renderer.maps.at(-1)!;
  const emptyArea = { lat: 51.7, lng: -0.13 };
  await act(async () => {
    if (movement === "momentum") map.panTo({ lat: 51.51, lng: -0.13 });
    map.point = emptyArea;
    if (movement !== "momentum") map.emit("moveend");
  });

  await click("Search here");
  expect(map.getCenter().wrap()).toEqual(emptyArea);
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(0);
  expect(host.textContent).toContain("No prices here yet");
  await click("View list");
  await click("View map");
  const reopened = renderer.maps.at(-1)!;
  expect(reopened.getCenter().wrap()).toEqual(emptyArea);

  await act(async () => reopened.panTo({ lat: 51.51, lng: -0.13 }));
  await click("Search here");
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
  expect(host.textContent).not.toContain("No prices here yet");
});

it.each(["price", "query"])("discards an unsearched pan when %s changes recenter the map", async (filter) => {
  await render();
  await click("View map");
  const map = renderer.maps.at(-1)!;
  await act(async () => map.panTo({ lat: 51.7, lng: -0.13 }));
  expect(button("Search here").disabled).toBe(false);

  await act(async () => {
    if (filter === "price") {
      const select = host.querySelector<HTMLSelectElement>('[aria-label="Price"]')!;
      select.value = "5";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const input = host.querySelector<HTMLInputElement>('[aria-label="Search pubs or areas"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Crown");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  expect(map.removed).toBe(false);
  expect(map.getCenter().wrap()).toEqual({ lat: 51.51, lng: -0.13 });
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
  expect(host.textContent).not.toContain("Search here");
});

it("keeps the map pannable after an empty area search and recovers prices", async () => {
  await render();
  expect(host.querySelector('a[aria-label="Pub Pal"]')?.getAttribute("href")).toBe("/pal");
  expect(host.querySelector('[aria-label="Listed pint prices"]')?.textContent).toContain("The Crown");
  await click("View map");
  const map = renderer.maps.at(-1)!;
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");

  await act(async () => map.panTo({ lat: 51.7, lng: -0.13 }));
  await click("Search here");
  expect(mapRegion()).not.toBeNull();
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(0);
  expect(map.removed).toBe(false);
  expect(map.getCenter().wrap()).toEqual({ lat: 51.7, lng: -0.13 });
  expect(host.textContent).toContain("No prices here yet");
  expect(host.querySelector('a[aria-label="Pub Pal"]')?.getAttribute("href")).toBe("/pal");

  await click("View list");
  expect(mapRegion()).toBeNull();
  await click("View map");
  const reopened = renderer.maps.at(-1)!;
  expect(reopened.removed).toBe(false);
  expect(reopened.getCenter().wrap()).toEqual({ lat: 51.7, lng: -0.13 });
  await act(async () => reopened.panTo({ lat: 51.51, lng: -0.13 }));
  await click("Search here");
  expect(reopened.removed).toBe(false);
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
  expect(host.textContent).not.toContain("No prices here yet");
  await click("View list");
  expect(host.querySelector('[aria-label="Listed pint prices"]')?.textContent).toContain("The Crown");
});

it("opens a usable map when the initial list has no prices", async () => {
  await render(false);
  await click("View map");
  const map = renderer.maps.at(-1)!;
  expect(mapRegion()).not.toBeNull();
  expect(host.textContent).toContain("No prices here yet");
  await act(async () => map.panTo({ lat: 51.51, lng: -0.13 }));
  await click("Search here");
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
  await click("View list");
  expect(host.querySelector('[aria-label="Listed pint prices"]')?.textContent).toContain("The Crown");
});

it("keeps a cold area search in place while prices load and after reopening", async () => {
  const pending = Promise.withResolvers<{ status: "ready"; rows: SlimVenue[] }>();
  loadIndex.mockImplementationOnce(() => pending.promise);
  const emptyArea = { lat: 51.7, lng: -0.13 };

  await render();
  expect(loadIndex).not.toHaveBeenCalled();
  await click("View map");
  const map = renderer.maps.at(-1)!;
  await act(async () => map.panTo(emptyArea));
  await click("Search here");

  expect(host.textContent).toContain("Loading prices…");
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(0);
  expect(map.removed).toBe(false);
  expect(map.getCenter().wrap()).toEqual(emptyArea);

  await click("View list");
  await click("View map");
  const loadingMap = renderer.maps.at(-1)!;
  expect(loadingMap.getCenter().wrap()).toEqual(emptyArea);
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(0);

  await act(async () => pending.resolve({ status: "ready", rows: venues }));
  expect(host.textContent).not.toContain("Loading prices…");
  expect(host.textContent).toContain("No prices here yet");
  expect(loadingMap.removed).toBe(false);
  expect(loadingMap.getCenter().wrap()).toEqual(emptyArea);
  expect(mapRegion()?.querySelectorAll("a")).toHaveLength(0);

  await click("View list");
  await click("View map");
  const reopened = renderer.maps.at(-1)!;
  expect(reopened.getCenter().wrap()).toEqual(emptyArea);
  await act(async () => reopened.panTo({ lat: 51.51, lng: -0.13 }));
  await click("Search here");
  expect(reopened.removed).toBe(false);
  expect(mapRegion()?.querySelector("a")?.textContent).toBe("£4.50");
});

it("keeps the listed central prices while a granted location waits for the full index", async () => {
  const pending = Promise.withResolvers<{ status: "ready"; rows: SlimVenue[] }>();
  loadIndex.mockImplementationOnce(() => pending.promise);
  vi.stubGlobal("navigator", {
    ...navigator,
    permissions: { query: async () => ({ state: "granted" }) },
    geolocation: {
      getCurrentPosition: (success: PositionCallback) =>
        success({ coords: { latitude: 51.5101, longitude: -0.1301 } } as GeolocationPosition),
    },
  });

  await render();
  await act(async () => { await Promise.resolve(); });

  expect(loadIndex).toHaveBeenCalled();
  const list = host.querySelector('[aria-label="Listed pint prices"]')!;
  expect(list.textContent).toContain("The Crown");
  expect(host.querySelector(".nearbyArea")?.textContent).toContain("From central London");

  await act(async () => pending.resolve({ status: "ready", rows: venues }));
  expect(host.querySelector(".nearbyArea")?.textContent).toContain("From your location");
  expect(host.querySelector('[aria-label="Listed pint prices"]')!.textContent).toContain("The Crown");
});
