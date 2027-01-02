// @vitest-environment jsdom
import { act, createElement, StrictMode, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NearPageClient from "@/components/nearme/NearPageClient";
import { PREFERRED_CITY_KEY } from "@/lib/cityPreference";
import NearMeNow from "@/components/nearme/NearMeNow";
import NearDeskNow from "@/components/nearme/NearDeskNow";
import NearDrinkFinder from "@/components/nearme/NearDrinkFinder";
import { londonDayKey } from "@/lib/londonHour";
import { noteNavigationStart } from "@/lib/pendingNavigation";
import { readRememberedArea, writeRememberedArea } from "@/lib/nightPatches";
import type { PricedPoint } from "@/lib/nearMeAnswer";
import type { DeskVenueLoad } from "@/lib/nearDeskVenues";
import { venueToPricedPoint } from "@/lib/nearMeAnswer";
import { slimVenueToPin } from "@/lib/slimPins";

const boundary = vi.hoisted(() => ({
  pathname: "/near",
  replace: vi.fn(), push: vi.fn(), slim: vi.fn(), pubs: vi.fn(), desks: vi.fn(), track: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => boundary.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ replace: boundary.replace, push: boundary.push }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/venuesSlim", () => ({
  loadSlimVenuesForCityResult: async (city: string) => ({ rows: await boundary.slim(city), status: "ready" }),
}));
vi.mock("@/lib/ukBasePubsNear", () => ({ readBasePubsNear: boundary.pubs }));
vi.mock("@/lib/nearDeskVenues", () => ({ loadDeskVenues: boundary.desks }));
vi.mock("@/lib/analytics", () => ({ trackEvent: boundary.track }));
vi.mock("@/components/nearme/useNearPriceTrust", async (original) => ({ ...(await original<object>()), useNearPriceTrust: () => undefined }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const pints: PricedPoint[] = [{
  id: "test-pub", name: "Test Pub", lat: 51.5136, lng: -0.1365,
  cheapestPrice: 4, borough: "Westminster",
  priceSource: "Pub menu", priceObservedAt: "2026-01-01",
}];
const desks: DeskVenueLoad = {
  status: "ready", source: "osm", observedAt: "2026-10-08",
  venues: [{
    id: "test-desk", name: "Test Desk", lat: 51.5136, lng: -0.1365,
    kind: "cafe", wifi: "yes", laptop: "allowed", openingHours: null,
  }],
};

let host: HTMLDivElement;
let root: Root | null;
let slimRead: ReturnType<typeof deferred<PricedPoint[]>>;
let deskRead: ReturnType<typeof deferred<DeskVenueLoad>>;
let locations: Array<Parameters<Geolocation["getCurrentPosition"]>>;
let geolocate: ReturnType<typeof vi.fn<Geolocation["getCurrentPosition"]>>;
const originalGeolocation = Object.getOwnPropertyDescriptor(navigator, "geolocation");

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/near?src=poster");
  localStorage.clear();
  vi.clearAllMocks();
  boundary.pathname = "/near";
  boundary.pubs.mockReset().mockResolvedValue([]);
  slimRead = deferred<PricedPoint[]>();
  deskRead = deferred<DeskVenueLoad>();
  boundary.slim.mockReset().mockReturnValue(slimRead.promise);
  boundary.desks.mockReturnValue(deskRead.promise);
  locations = [];
  geolocate = vi.fn<Geolocation["getCurrentPosition"]>((...request) => {
    locations.push(request);
  });
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: geolocate } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  host.remove();
  vi.restoreAllMocks();
  if (originalGeolocation) Object.defineProperty(navigator, "geolocation", originalGeolocation);
  else Reflect.deleteProperty(navigator, "geolocation");
});

function render(mode: "pint" | "desk", patch = "soho", strict = false, autoLocate = false) {
  const surface = mode === "pint"
    ? createElement(NearMeNow, { initialPatchId: patch, syncPatchToUrl: true, showPriceTrust: true, autoLocate })
    : createElement(NearDeskNow, { initialPatchId: patch, syncPatchToUrl: true, autoLocate });
  act(() => root?.render(strict ? createElement(StrictMode, null, surface) : surface));
}

const address = () => window.location.pathname + window.location.search;

async function completeRead() {
  await act(async () => {
    slimRead.resolve(pints);
    deskRead.resolve(desks);
  });
}

it("drops a loaded regional pack when a London patch replaces the location search", async () => {
  localStorage.setItem(PREFERRED_CITY_KEY, "leeds");
  const open = async (query: string) => {
    window.history.replaceState(null, "", `/near?${query}`);
    await act(async () => root?.render(createElement(NearPageClient, {})));
  };
  boundary.slim.mockResolvedValueOnce(pints.map((pub) => ({ ...pub, name: "Leeds pub", lat: 53.7965, lng: -1.5478 })));
  await open("locate=1");
  await act(async () => completeLocation("success", 53.7965, -1.5478));
  expect(host.textContent).toContain("Leeds pub");

  await open("patch=soho");
  await act(async () => slimRead.resolve(pints));
  expect(boundary.slim.mock.calls.map(([city]) => city)).toEqual(["leeds", "london"]);
  expect(host.textContent).toContain("Test Pub");
  expect(host.textContent).not.toContain("Leeds pub");
});

it("answers for the city that the person stands in, until they pick an area", async () => {
  const open = async (query: string) => {
    window.history.replaceState(null, "", `/near?${query}`);
    await act(async () => root?.render(createElement(NearPageClient, {})));
  };
  boundary.slim.mockImplementation(async (city) => city === "leeds"
    ? pints.map((pub) => ({ ...pub, name: "Leeds pub", lat: 53.7965, lng: -1.5478 })) : pints);
  await open("locate=1");
  await act(async () => completeLocation("success", 53.7965, -1.5478));
  expect(host.querySelector(".nmnList")?.textContent).toContain("Leeds pub");
  expect(geolocate).toHaveBeenCalledOnce();
  await open("patch=soho");
  expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
  // The first address again does not bring the old place back.
  await open("locate=1");
  expect(host.textContent).not.toContain("Leeds pub");
  expect(geolocate).toHaveBeenCalledTimes(2);
});

const inSoho = { initialLocation: { lat: 51.5136, lng: -0.1365 } };

it("shows the nearest pub first when a new drink is outside the walk", async () => {
  const centre = { lat: 52.7077, lng: -2.7541 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const coke = String(url).includes("/coke/");
    const price = (pence: number) => [[pence, coke ? "Coke" : "Lager", coke ? "330 ml" : "Pint", "2026-12-01"]];
    return Response.json({ cells: [], pubs: [
      ["nearer", "Nearer pub", coke ? 52.667 : 52.707, centre.lng, price(450)],
      ["further", "Further pub", coke ? 52.572 : 52.703, centre.lng, price(350)],
    ] });
  });
  const first = () => host.querySelector(".nmnDrinkPubName")?.textContent;
  const pick = async (name: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent === name);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  await act(async () => root?.render(<NearDrinkFinder centre={centre} />));
  expect(first()).toBe("Nearer pub");
  await pick("Show cheapest first");
  expect(first()).toBe("Further pub");
  await pick("Coke");
  expect(host.textContent).toContain("The nearest is 4.5 km away");
  expect(first()).toBe("Nearer pub");
  await pick("Pint");
  expect(first()).toBe("Further pub");
});

it.each([
  ["the location", inSoho, "near you"],
  ["the area", { initialPatchId: "soho" }, "around Soho"],
])("says once that a failed read is a failed read, and Try again answers %s", async (_, asked, place) => {
  boundary.slim.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(pints);
  await act(async () => root?.render(createElement(NearMeNow, asked)));
  expect(host.textContent).toContain(`Couldn't load pint prices ${place}.`);
  expect(host.textContent).not.toMatch(/priced pubs|mapped|No recent|No priced/);

  const retries = Array.from(host.querySelectorAll("button")).filter((button) => button.textContent?.trim() === "Try again");
  expect(retries).toHaveLength(1);
  await act(async () => retries[0]?.click());
  expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
  expect(host.textContent).not.toContain("Couldn't load");
  expect(geolocate).not.toHaveBeenCalled();
});

it.each([
  ["one tap recovers both", true, "pint"],
  ["a drink read that fails again keeps its own message", false, "guinness"],
] as const)("shows one error when the pints and the drinks both fail: %s", async (_, drinksRecover, drink) => {
  let online = false;
  const drinkArea = { cells: ["206_-1"], pubs: [["test-pub", "Drink Pub", 51.5137, -0.1365, [[450, "Test Lager", "Pint", "2026-12-01"]]]] };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (!online || !String(url).includes("/api/near-drinks/")) throw new Error("offline");
    return Response.json(drinkArea);
  });
  boundary.slim.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(pints);
  const retries = () => Array.from(host.querySelectorAll("button")).filter((button) => button.textContent?.trim() === "Try again");
  await act(async () => root?.render(createElement(NearMeNow, { ...inSoho, drinkSearch: { drink } })));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(globalThis.fetch).toHaveBeenCalled();
  });
  expect(host.textContent?.match(/could ?n.t|could not/gi)).toHaveLength(1);
  expect(retries()).toHaveLength(1);

  online = drinksRecover;
  await act(async () => retries()[0]?.click());
  if (!drinksRecover) {
    await vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toMatch(/Couldn’t load \S+ prices\./); });
    expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
    expect(retries()).toHaveLength(1);
    online = true;
    await act(async () => retries()[0]?.click());
  }
  await vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain("Test Lager"); });
  expect(retries()).toHaveLength(0);
});

it("answers a remembered borough again after a failed read", async () => {
  writeRememberedArea({ kind: "borough", name: "Westminster" });
  boundary.slim.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(pints);
  render("pint", "", false, true);
  await act(async () => completeLocation("denied"));
  expect(host.textContent).toContain("Couldn't load pint prices around Westminster.");
  const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Try again");
  await act(async () => retry?.click());
  expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
  expect(geolocate).toHaveBeenCalledOnce();
});

it("reads the pub list again for the next area after a failed read", async () => {
  boundary.slim.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(pints);
  render("pint", "camden");
  await act(async () => {});
  render("pint", "soho");
  await act(async () => {});
  expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
});

it.each([
  ["a location", inSoho, "No pub prices near you yet."],
  ["an area", { initialPatchId: "soho" }, "No prices around Soho yet."],
  ["a place outside our cities", { initialLocation: { lat: 57.4778, lng: -4.2247 } }, "This list doesn't cover your area yet. Try the map.Tap Near me on the map"],
  ["a place outside the map", { initialLocation: { lat: 48.8566, lng: 2.3522 } }, "The map covers the UK and Ireland."],
])("keeps its words for %s that really has no priced pub", async (_, asked, words) => {
  boundary.slim.mockResolvedValueOnce([]);
  await act(async () => root?.render(createElement(NearMeNow, asked)));
  expect(host.textContent?.replaceAll("\u2019", "'")).toContain(words);
  expect(host.textContent).not.toContain("Couldn't load");
});

it("can name a nearby unpriced pub without saying the area is missing", async () => {
  const at = { lat: 51.3727, lng: -0.4929 };
  boundary.slim.mockResolvedValueOnce(pints);
  boundary.pubs.mockResolvedValue([{ id: "venue-uk-n2", name: "Local Pub", kind: "pub", ...at, address: "Addlestone" }]);
  await act(async () => root?.render(createElement(NearMeNow, { initialLocation: at })));
  expect(host.textContent).toContain("Local Pub");
  expect(host.textContent).not.toMatch(/reach your area|cover this area|Westminster/);
});

it("answers in Dublin without reading a London list or asking for location again", async () => {
  const at = { lat: 53.34546, lng: -6.26407 };
  boundary.pubs.mockResolvedValue([{
    id: "venue-ie-w294962764", name: "The Temple Bar", kind: "pub", ...at,
    address: "Temple Bar, Dublin", currency: "EUR", listedPint: [863, londonDayKey(Date.now())],
  }]);
  await act(async () => root?.render(createElement(NearMeNow, { initialLocation: at })));
  expect(host.querySelector(".nmnList")?.textContent).toContain("€8.63");
  expect(host.textContent).not.toContain("£");
  expect(boundary.slim).not.toHaveBeenCalled();
  expect(geolocate).not.toHaveBeenCalled();
});

describe("pint answer telemetry", () => {
  it("shows a valid pint when the map supplies its resident venue projection", async () => {
    const venues = [
      { id: "bottle", name: "Bottle Venue", lat: 51.5136, lng: -0.1365, cheapestPrice: 2.49, cheapestPint: "BOTTLED BEER", borough: "Westminster", priceSource: "Pub menu", priceObservedAt: "2026-01-01" },
      { id: "pint", name: "Pint Venue", lat: 51.5136, lng: -0.1365, cheapestPrice: 5, cheapestPint: "Lager", borough: "Westminster", priceSource: "Pub menu", priceObservedAt: "2026-01-01" },
    ].map(slimVenueToPin).map(venueToPricedPoint);
    await act(async () => {
      root?.render(createElement(NearMeNow, { venues, initialLocation: { lat: 51.5136, lng: -0.1365 }, titledByHost: true }));
    });
    // The bottle price never enters the pint list. The pub itself may still be
    // the nearest listed pub, which shows no price.
    const list = host.querySelector(".nmnList")?.textContent ?? "";
    expect(list).toContain("Pint Venue");
    expect(list).not.toContain("Bottle Venue");
    expect(host.textContent).not.toContain("£2.49");
    expect(boundary.slim).not.toHaveBeenCalled();
  });

  it("asks the map for a new location and names no old pub before the map holds the new pubs", async () => {
    const newPlace = { lat: 51.4847, lng: -0.0039 };
    const newPubs = [...pints, { ...pints[0]!, id: "new-pub", name: "New Place Pub", ...newPlace }];
    const asked = vi.fn();
    let setMap!: (next: Partial<{ venues: PricedPoint[]; near: typeof newPlace; locating: boolean }>) => void;
    function MapHost() {
      const [map, setState] = useState({ venues: pints, near: { lat: 51.5136, lng: -0.1365 }, locating: false });
      useEffect(() => { setMap = (next) => setState((held) => ({ ...held, ...next })); }, []);
      const locate = () => { asked(); setMap({ locating: true }); };
      return createElement(NearMeNow, {
        venues: map.venues, initialLocation: map.near, hostLocate: { locating: map.locating, locate }, titledByHost: true,
      });
    }
    const nearest = () => host.querySelector(".nmnNearest")?.textContent;
    await act(async () => root?.render(createElement(MapHost)));
    expect(nearest()).toContain("Test Pub");

    const update = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Update location"));
    await act(async () => update?.click());
    expect(asked).toHaveBeenCalledOnce();
    expect(geolocate).not.toHaveBeenCalled();
    expect(nearest()).toContain("Test Pub");

    // The location arrives before the pubs around it.
    await act(async () => setMap({ near: newPlace }));
    expect(nearest()).toBeUndefined();
    expect(host.textContent).toContain("Loading prices near you");
    await act(async () => setMap({ venues: newPubs, locating: false }));
    expect(nearest()).toContain("New Place Pub");
  });

  it("does not re-answer the same supplied venue list on a host render", async () => {
    const venues = [...pints];
    const initialLocation = { lat: 51.5136, lng: -0.1365 };
    for (let pass = 0; pass < 2; pass += 1) {
      await act(async () => {
        root?.render(createElement(NearMeNow, { venues, initialLocation, showPriceTrust: true }));
      });
      expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
      expect(boundary.track.mock.calls).toEqual([
        ["near_answer_ready", { source: "location", resultBand: "1-3" }],
      ]);
    }
    expect(geolocate).not.toHaveBeenCalled();
    expect(boundary.slim).not.toHaveBeenCalled();
  });

  it("tracks only the newest patch when a superseded read completes", async () => {
    render("pint", "soho");
    render("pint", "camden");
    expect(boundary.track).not.toHaveBeenCalled();
    await completeRead();
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "camden" });
    expect(address()).toBe("/near?src=poster&patch=camden");
    expect(boundary.track.mock.calls).toEqual([
      ["near_answer_ready", { source: "picked-area", resultBand: "1-3" }],
    ]);
  });

  it("keeps a self-authored patch answer and tracks a coarse open before navigation", async () => {
    render("pint", "");
    const patchButton = Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "Soho");
    if (!patchButton) throw new Error("Expected the Soho patch button");
    act(() => patchButton.click());
    const pint = pints[0];
    if (!pint) throw new Error("Expected a pint fixture");
    const rows = Array.from({ length: 5 }, (_, index) => ({
      ...pint, id: `private-pub-${index}`, name: `Pub ${index + 1}`,
      cheapestPrice: 4 + index / 10,
    }));
    await act(async () => slimRead.resolve(rows));
    expect(boundary.track.mock.calls).toEqual([
      ["near_answer_ready", { source: "picked-area", resultBand: "4+" }],
    ]);
    expect(address()).toBe("/near?src=poster&patch=soho");
    render("pint", "soho");
    expect(boundary.track).toHaveBeenCalledOnce();
    const venueButton = Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Pub 2"));
    if (!venueButton) throw new Error("Expected the second pub button");
    act(() => venueButton.click());
    expect(boundary.track.mock.calls).toEqual([
      ["near_answer_ready", { source: "picked-area", resultBand: "4+" }],
      ["near_venue_opened", { source: "picked-area", positionBand: "2-3" }],
    ]);
    expect(boundary.push).toHaveBeenCalledWith("/map?sel=private-pub-1");
    const openedOrder = boundary.track.mock.invocationCallOrder[1];
    const navigationOrder = boundary.push.mock.invocationCallOrder[0];
    if (openedOrder === undefined) throw new Error("Expected the venue-open event call order");
    if (navigationOrder === undefined) throw new Error("Expected the navigation call order");
    expect(openedOrder).toBeLessThan(navigationOrder);
  });
});

describe.each(["pint", "desk"] as const)("%s answer ownership", (mode) => {
  it.each(["pathname exit before cleanup", "unmount"])("rejects a pending patch read after %s", async (exit) => {
    render(mode);
    expect(mode === "pint" ? boundary.slim : boundary.desks).toHaveBeenCalledOnce();
    if (exit === "unmount") {
      act(() => root?.unmount());
      root = null;
    } else {
      window.history.replaceState(null, "", "/");
    }
    await completeRead();
    expect(readRememberedArea()).toBeNull();
    expect(address()).toBe(exit === "unmount" ? "/near?src=poster" : "/");
    expect(boundary.track).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain(mode === "pint" ? "Test Pub" : "Test Desk");
  });

  it("keeps an active patch answer, poster query and event through Strict Mode replay", async () => {
    render(mode, "soho", true);
    await completeRead();
    expect(host.textContent).toContain(mode === "pint" ? "Test Pub" : "Test Desk");
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "soho" });
    expect(address()).toBe(mode === "pint" ? "/near?src=poster&patch=soho" : "/near?src=poster&mode=desk&patch=soho");
    expect(boundary.track).toHaveBeenCalledOnce();
  });

  it("lets a late answer leave a page on its way alone, and a newer tap here cancel it, without asking for this page again", async () => {
    const leave = () => {
      window.history.replaceState({ __NA: true }, "", window.location.href);
      noteNavigationStart("/social");
    };
    leave();
    render(mode, "soho");
    await completeRead();
    expect(address()).toContain("patch=soho");
    expect(window.history.state).toEqual({ __NA: true });

    await act(async () => {
      const chip = [...host.querySelectorAll("button")].find((entry) => entry.textContent === "Camden");
      const menu = host.querySelector("select");
      if (menu) menu.value = "camden";
      if (mode === "pint") chip?.click();
      else menu?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(address()).toContain("patch=camden");
    expect(window.history.state).toBeNull();

    leave();
    await act(async () => [...host.querySelectorAll("button")].find((entry) => /my location/.test(entry.textContent ?? ""))?.click());
    expect(geolocate).toHaveBeenCalledOnce();
    expect(window.history.state).toBeNull();
    expect(boundary.replace).not.toHaveBeenCalled();
  });

  it.each(["success", "denied", "unavailable"] as const)("ignores late geolocation %s before and after cleanup", async (outcome) => {
    for (const unmount of [false, true]) {
      render(mode, "", false, true);
      expect(locations).toHaveLength(1);
      window.history.replaceState(null, "", "/");
      if (unmount) {
        act(() => root?.unmount());
        root = null;
      }
      act(() => completeLocation(outcome));
      await completeRead();
      expect(boundary.slim).not.toHaveBeenCalled();
      expect(boundary.desks).not.toHaveBeenCalled();
      expect(readRememberedArea()).toBeNull();
      expect(address()).toBe("/");
      expect(boundary.track).not.toHaveBeenCalled();
      if (root) act(() => root?.unmount());
      root = createRoot(host);
      locations = [];
      window.history.replaceState(null, "", "/near?src=poster");
    }
  });

  it.each(["success", "denied", "unavailable"] as const)("keeps active geolocation %s through Strict Mode replay", async (outcome) => {
    render(mode, "", true, true);
    expect(geolocate).toHaveBeenCalledOnce();
    const request = geolocate.mock.calls[0];
    if (!request) throw new Error("Expected an active geolocation request");
    expect(request[2]).toEqual({ enableHighAccuracy: false, timeout: 7000, maximumAge: 60_000 });
    act(() => completeLocation(outcome));
    await completeRead();
    expect(host.textContent).toContain(mode === "pint" ? "Test Pub" : "Test Desk");
    expect(boundary.track).toHaveBeenCalledOnce();
    if (outcome === "success") {
      expect(readRememberedArea()).toBeNull();
      expect(address()).toBe("/near?src=poster");
    } else {
      expect(readRememberedArea()).toEqual({ kind: "patch", id: "central" });
      expect(address()).toContain("patch=central");
    }
  });

  it.each(["success", "denied", "unavailable"] as const)("asks the device for a new position on an update, and keeps the answer until %s", async (outcome) => {
    const pub = mode === "pint" ? "Test Pub" : "Test Desk";
    render(mode, "", false, true);
    await act(async () => completeLocation("success"));
    await completeRead();
    const button = () => [...host.querySelectorAll("button")].find((entry) => /Updat/.test(entry.textContent ?? ""));
    await act(async () => button()?.click());
    expect(locations[1]?.[2]).toMatchObject({ maximumAge: 0 });
    expect(host.textContent).toContain(pub);
    expect(button()?.textContent).toContain("Updating");
    await act(async () => button()?.click());
    expect(locations).toHaveLength(2);

    locations.shift();
    await act(async () => completeLocation(outcome));
    if (outcome === "unavailable") {
      // The browser's stored position is the last hope.
      locations.shift();
      await act(async () => completeLocation(outcome));
    }
    expect(host.textContent).toContain(pub);
    expect(button()?.textContent).toContain("Update location");
    expect(host.textContent?.includes("the last one") || host.textContent?.includes("your last position")).toBe(outcome !== "success");
    expect(readRememberedArea()).toBeNull();
  });

  it("lets a newer patch win over an older location request", async () => {
    render(mode, "", false, true);
    render(mode, "soho", false, true);
    await completeRead();
    act(() => completeLocation("denied"));
    await completeRead();
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "soho" });
    expect(address()).toContain("patch=soho");
    expect(boundary.track).toHaveBeenCalledOnce();
  });

  it("rejects a location answer whose pack finishes after route exit", async () => {
    render(mode, "", false, true);
    act(() => completeLocation("success"));
    expect(mode === "pint" ? boundary.slim : boundary.desks).toHaveBeenCalledOnce();
    window.history.replaceState(null, "", "/");
    await completeRead();
    expect(host.textContent).not.toContain(mode === "pint" ? "Test Pub" : "Test Desk");
    expect(boundary.track).not.toHaveBeenCalled();
    expect(address()).toBe("/");
    expect(readRememberedArea()).toBeNull();
  });

  it("keeps the remembered patch when location is denied", async () => {
    writeRememberedArea({ kind: "patch", id: "soho" });
    render(mode, "", false, true);
    act(() => completeLocation("denied"));
    await completeRead();
    expect(host.textContent).toContain(mode === "pint" ? "Test Pub" : "Test Desk");
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "soho" });
    expect(address()).toBe(mode === "pint" ? "/near?src=poster&patch=soho" : "/near?src=poster&mode=desk&patch=soho");
  });

  it("leaves bare Near idle and lets an explicit patch beat auto-location", async () => {
    render(mode, "");
    expect(geolocate).not.toHaveBeenCalled();
    expect(boundary.slim).not.toHaveBeenCalled();
    expect(boundary.desks).not.toHaveBeenCalled();
    render(mode, "soho", false, true);
    await completeRead();
    expect(geolocate).not.toHaveBeenCalled();
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "soho" });
  });
});

function completeLocation(outcome: "success" | "denied" | "unavailable", latitude = 51.5136, longitude = -0.1365) {
  const request = locations[0];
  if (!request) throw new Error("Expected a pending geolocation request");
  const [success, failure] = request;
  if (outcome === "success") {
    success({ coords: { latitude, longitude } } as GeolocationPosition);
  } else {
    if (!failure) throw new Error("Expected a geolocation error callback");
    failure({ code: outcome === "denied" ? 1 : 2, PERMISSION_DENIED: 1 } as GeolocationPositionError);
  }
}

it.each(["a recent row", "no recent rows"])("keeps the embedded Map answer browse-only with %s", async (coverage) => {
  window.history.replaceState(null, "", "/map");
  boundary.pathname = "/map";
  const rows: PricedPoint[] = coverage === "a recent row"
    ? [{ id: "recent-pub", name: "Recent Pub", borough: "Westminster", cheapestPrice: 5, lat: 51.5136, lng: -0.1365, priceSource: "Pub menu", priceObservedAt: londonDayKey(Date.now()) }]
    : [];
  const loadPints = vi.fn().mockResolvedValue(rows);
  await act(async () => root?.render(createElement(NearMeNow, {
    venues: pints, initialLocation: { lat: 51.5136, lng: -0.1365 }, loadPints, onSelectVenue: vi.fn(), syncPatchToUrl: false,
  })));
  expect(loadPints).toHaveBeenCalled();
  const list = host.querySelector(".nmnList")?.textContent ?? "";
  expect(list).not.toContain("Test Pub");
  if (rows.length > 0) expect(list).toContain("Recent Pub");
  else expect(host.textContent).toContain("No recent pint prices near you");
  expect(geolocate).not.toHaveBeenCalled();
  expect(address()).toBe("/map");
  expect(readRememberedArea()).toBeNull();
});

it("keeps a remembered borough fallback without syncing a patch URL", async () => {
  writeRememberedArea({ kind: "borough", name: "Westminster" });
  render("pint", "", false, true);
  act(() => completeLocation("denied"));
  await completeRead();
  expect(host.textContent).toContain("Test Pub");
  expect(readRememberedArea()).toEqual({ kind: "borough", name: "Westminster" });
  expect(address()).toBe("/near?src=poster");
  expect(boundary.track).toHaveBeenCalledOnce();
});

it("reads the work spots again after a failed read, and keeps the reader's place on the page", async () => {
  boundary.desks.mockResolvedValueOnce({ status: "failed", source: "osm", observedAt: null, venues: [] }).mockResolvedValueOnce(desks);
  await act(async () => render("desk"));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Couldn't load work spots near here.");
  const retry = host.querySelector<HTMLButtonElement>("[role=alert] button")!;
  retry.focus();
  await act(async () => retry.click());
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(host.textContent).toContain("Test Desk");
  expect(host.contains(document.activeElement)).toBe(true);
});
