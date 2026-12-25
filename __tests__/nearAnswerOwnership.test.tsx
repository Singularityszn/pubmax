// @vitest-environment jsdom
import { act, createElement, StrictMode, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NearPageClient from "@/components/nearme/NearPageClient";
import NearMeNow from "@/components/nearme/NearMeNow";
import NearDeskNow from "@/components/nearme/NearDeskNow";
import { readRememberedArea, writeRememberedArea } from "@/lib/nightPatches";
import type { PricedPoint } from "@/lib/nearMeAnswer";
import type { DeskVenueLoad } from "@/lib/nearDeskVenues";
import { venueToPricedPoint } from "@/lib/nearMeAnswer";
import { slimVenueToPin } from "@/lib/slimPins";

const boundary = vi.hoisted(() => ({
  pathname: "/near",
  replace: vi.fn(), push: vi.fn(), slim: vi.fn(), desks: vi.fn(), track: vi.fn(),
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

async function completeRead() {
  await act(async () => {
    slimRead.resolve(pints);
    deskRead.resolve(desks);
  });
}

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

it("answers a remembered borough again after a failed read", async () => {
  writeRememberedArea({ kind: "borough", name: "Westminster" });
  boundary.slim.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(pints);
  render("pint", "", false, true);
  await act(async () => completeLocation("denied"));
  expect(host.textContent).toContain("We could not read the pint prices around Westminster just now.");
  const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Try again");
  await act(async () => retry?.click());
  expect(host.querySelector(".nmnList")?.textContent).toContain("Test Pub");
  expect(geolocate).toHaveBeenCalledOnce();
});

it.each([
  ["a location", inSoho, "We don't have priced pubs right where you are yet"],
  ["an area", { initialPatchId: "soho" }, "No priced pubs logged around Soho yet."],
  ["a place outside our cities", { initialLocation: { lat: 57.4778, lng: -4.2247 } }, "This list doesn't reach your area yet. Try the map.Tap Near me on the map"],
  ["a place outside the UK", { initialLocation: { lat: 53.3498, lng: -6.2603 } }, "You are outside the UK."],
])("keeps its words for %s that really has no priced pub", async (_, asked, words) => {
  boundary.slim.mockResolvedValueOnce([]);
  await act(async () => root?.render(createElement(NearMeNow, asked)));
  expect(host.textContent?.replaceAll("\u2019", "'")).toContain(words);
  expect(host.textContent).not.toContain("could not read");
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
    expect(host.textContent).toContain("Loading pint prices near you");
    await act(async () => setMap({ venues: newPubs, locating: false }));
    expect(nearest()).toContain("New Place Pub");
  });
});

describe.each(["pint", "desk"] as const)("%s answer ownership", (mode) => {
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
      expect(boundary.replace).not.toHaveBeenCalled();
    } else {
      expect(readRememberedArea()).toEqual({ kind: "patch", id: "central" });
      expect(boundary.replace).toHaveBeenCalledOnce();
    }
  });

  it("lets a newer patch win over an older location request", async () => {
    render(mode, "", false, true);
    render(mode, "soho", false, true);
    await completeRead();
    act(() => completeLocation("denied"));
    await completeRead();
    expect(readRememberedArea()).toEqual({ kind: "patch", id: "soho" });
    expect(boundary.replace).toHaveBeenCalledOnce();
    expect(boundary.track).toHaveBeenCalledOnce();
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
