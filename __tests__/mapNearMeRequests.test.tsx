// @vitest-environment jsdom

import { act, createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useNearbyCameraFraming } from "@/components/map/canvas/useMapCamera";
import { useNearMeRequests, type PendingNearMeRequest } from "@/components/map/pubmap/useNearMeRequests";
import { currentCameraRequestToken, nextCameraRequestToken } from "@/lib/cameraIntent";
import { lastMapView, rememberMapView } from "@/lib/mapHistoryCamera";
import { watchCurrentPosition } from "@/lib/mapLocationExposure";
import { readMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import type { CityId } from "@/lib/cities";
import { mapVisibleBand, nearMeCameraFrame, nearestPlace } from "@/lib/nearMeMapFrame";
import type { Venue } from "@/lib/venues";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const watchAround = vi.hoisted(() => vi.fn());
vi.mock("@/components/nearme/useUncoveredPubs", () => ({ watchAround }));
vi.mock("@/lib/mapReaderPosition", () => ({ latchMapReaderLocationWatch: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let actions: ReturnType<typeof useNearMeRequests>;
let pendingRequest: PendingNearMeRequest | null;
let answered: { lat: number; lng: number } | null;
let ownRoute = false;
let ask: (() => void) | null = null;
const callbacks: { success: PositionCallback; error: PositionErrorCallback | null | undefined; options: PositionOptions | undefined }[] = [];
const position: GeolocationPosition = {
  coords: { latitude: 51.51, longitude: -0.13, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null, toJSON: () => ({}) },
  timestamp: 1, toJSON: () => ({}),
};
const error: GeolocationPositionError = { code: 1, message: "denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
const area = { cityId: "london", label: "Soho", slug: "soho", kind: "night-area", center: [-0.13, 51.51] } satisfies Parameters<typeof writeMapChosenArea>[0];

function Probe({ cityId = "london", stopCount = cityId === "london" ? 4 : 6 }: { cityId?: CityId; stopCount?: number }) {
  const [request, setRequest] = useState<PendingNearMeRequest | null>(null);
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [token, setToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picker, setPicker] = useState<string | null>(null);
  const requests = useNearMeRequests({
    cityId, stopCount, answeredLocation: answered, invalidatePrivateCamera: () => {},
    setNearbyError: setError, setNearbyLoading: setLoading, setUserLocation: setLocation,
    setNearbyRequestToken: setToken, setPendingNearMeRequest: setRequest,
    openChooseAreaRef: useRef((note?: string | null) => setPicker(note ?? null)), openPlanning: () => {},
    replaceRoute: (_name, _ids, load) => { if (ownRoute) ask = load; else load(); return ownRoute; },
  });
  useEffect(() => {
    pendingRequest = request;
    actions = requests;
  });
  return createElement("output", null, JSON.stringify({ request, location, token, error, loading, picker }));
}

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  callbacks.length = 0;
  push.mockReset();
  answered = null;
  ownRoute = false;
  vi.stubGlobal("navigator", { geolocation: {
    getCurrentPosition: (success: PositionCallback, error?: PositionErrorCallback | null, options?: PositionOptions) => callbacks.push({ success, error, options }),
  } });
  writeMapChosenArea(area);
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  delete (window as Window & { __pubmaxMapLocationExposed?: boolean }).__pubmaxMapLocationExposed;
  vi.unstubAllGlobals();
});

it.each(["tap", "arrival", "resume", "crawl"] as const)("releases stale %s location success and error without changing the area", (mode) => {
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  nextCameraRequestToken();
  writeMapChosenArea(area);
  const before = JSON.parse(host.textContent ?? "{}");
  act(() => callbacks[0]!.success(position));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ ...before, loading: false });
  expect(readMapChosenArea()).toEqual(area);
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  nextCameraRequestToken();
  act(() => callbacks[0]!.error?.(error));
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ loading: true });
  act(() => callbacks[1]!.error?.(error));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ ...before, loading: false });
  expect(readMapChosenArea()).toEqual(area);
});

it.each([["crawl", "/map/leeds?stops=4"], ["map", "/map/leeds"]] as const)("keeps the map and its own route until the reader agrees to a %s in another city", (kind, address) => {
  ownRoute = true;
  act(() => kind === "crawl" ? actions.startNearbyCrawl() : actions.showNearbyMap());
  act(() => callbacks[0]!.success({ ...position, coords: { ...position.coords, latitude: 53.79965, longitude: -1.54912 } }));
  expect(push).not.toHaveBeenCalled();
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ request: null, loading: false });
  act(() => ask!());
  expect(push).toHaveBeenCalledExactlyOnceWith(address);
});

it.each(["tap", "arrival", "resume", "crawl"] as const)("releases a superseded pending %s request", (mode) => {
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  act(() => callbacks[0]!.success(position));
  const request = pendingRequest!;
  expect(JSON.parse(host.textContent ?? "{}").loading).toBe(true);
  nextCameraRequestToken();
  writeMapChosenArea(area);
  act(() => { expect(request.isCurrent()).toBe(false); });
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ request: null, loading: false, error: null });
  expect(readMapChosenArea()).toEqual(area);
});

it.each(["tap", "resume", "crawl"] as const)("preserves a newer %s request when older callbacks settle", (mode) => {
  act(() => actions.runNearMe("tap"));
  act(() => callbacks[0]!.success(position));
  const previous = pendingRequest!;
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  const before = host.textContent;
  act(() => {
    expect(previous.isCurrent()).toBe(false);
    previous.finish();
    callbacks[0]!.error?.(error);
  });
  expect(host.textContent).toBe(before);
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ request: null, loading: true });
  act(() => callbacks[1]!.success(position));
  const current = pendingRequest!;
  act(() => {
    previous.finish();
    callbacks[0]!.success(position);
  });
  expect(pendingRequest).toBe(current);
  expect(current.isCurrent()).toBe(true);
  act(() => current.finish());
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ request: null, loading: false });
});

it.each(["tap", "arrival", "resume", "crawl"] as const)("publishes current %s location with its originating token", (mode) => {
  const previousToken = currentCameraRequestToken();
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  const requestToken = currentCameraRequestToken();
  expect(requestToken).toBe(mode === "resume" ? previousToken : previousToken + 1);
  expect(callbacks[0]!.options).toEqual({ enableHighAccuracy: false, timeout: 7000, maximumAge: 60_000 });
  act(() => callbacks[0]!.success(position));
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({
    request: { kind: mode === "crawl" ? "crawl" : "map", location: { lat: 51.51, lng: -0.13 }, requestToken },
    location: { lat: 51.51, lng: -0.13 }, token: mode === "crawl" || mode === "resume" ? 0 : requestToken,
  });
  expect(readMapChosenArea()).toEqual(mode === "crawl" ? area : {
    cityId: "london", label: "Near me", slug: "near-me", kind: "near-me",
  });
});

it.each(["tap", "update", "crawl"] as const)("asks the device for a new position when a %s follows an answer", (mode) => {
  act(() => actions.runNearMe("tap"));
  act(() => callbacks[0]!.success(position));
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  expect(callbacks[1]!.options).toEqual({ enableHighAccuracy: false, timeout: 7000, maximumAge: 0 });
});

it("every running watch lets go before each press, the first one too, and starts again after it", async () => {
  const steps: string[] = [];
  const request = vi.spyOn(navigator.geolocation, "getCurrentPosition").mockImplementation(() => { steps.push("ask"); });
  const watch = (name: string) => ({
    watchPosition: (success: PositionCallback) => { steps.push(`${name} on`); success(position); return 1; },
    clearWatch: () => { steps.push(`${name} off`); },
  });
  const stops = ["dot", "share"].map((name) => watchCurrentPosition(() => {}, null, {}, watch(name)));
  steps.length = 0;
  for (let press = 0; press < 2; press += 1) {
    await act(async () => actions.runNearMe("tap"));
    expect(steps.splice(0)).toEqual(["dot off", "share off", "ask", "dot on", "share on"]);
  }
  for (const stop of stops) stop();
  steps.length = 0;
  await act(async () => actions.runNearMe("tap"));
  expect(steps).toEqual(["ask"]);
  request.mockRestore();
});

it.each([
  { stored: "a newer place", at: 2, latitude: 51.48, answers: true },
  { stored: "a place from before the last answer", at: 0, latitude: 51.48, answers: false },
  { stored: "the last answer's place", at: 2, latitude: 51.51, answers: false },
  { stored: "nothing recent", answers: false },
  { stored: "a newer place, but location is refused", at: 2, latitude: 51.48, code: 1, answers: false },
])("when the device gives no new position and the browser holds $stored, it answers: $answers", ({ at, latitude, code = 3, answers }) => {
  act(() => actions.runNearMe("tap"));
  act(() => callbacks[0]!.success(position));
  act(() => pendingRequest!.finish());
  answered = { lat: 51.51, lng: -0.13 };
  act(() => root.render(createElement(Probe)));
  act(() => actions.runNearMe("update"));
  act(() => callbacks[1]!.error?.({ ...error, code }));
  expect(callbacks).toHaveLength(code === 1 ? 2 : 3);
  if (code !== 1) {
    expect(callbacks[2]!.options).toMatchObject({ timeout: 0, maximumAge: 60_000 });
    act(() => latitude === undefined ? callbacks[2]!.error?.(error)
      : callbacks[2]!.success({ ...position, coords: { ...position.coords, latitude }, timestamp: at }));
  }
  const state = JSON.parse(host.textContent ?? "{}");
  expect(state.request?.location ?? null).toEqual(answers ? { lat: latitude, lng: -0.13 } : null);
  expect(state.error === null).toBe(answers);
});

const failures = [
  { code: 1, message: "Location access was denied. Pick an area or allow location in your browser settings." },
  { code: 2, message: "We could not find your location. Check your signal or pick an area." },
  { code: 3, message: "We could not get your location in time. Try again or pick an area." },
  { code: null, message: "This browser cannot share your location. Pick an area instead." },
];

it.each(["tap", "arrival", "resume", "crawl"] as const)("reports current %s location failures and releases loading", (mode) => {
  for (const { code, message } of failures) {
    if (code === null) vi.stubGlobal("navigator", {});
    act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
    if (code !== null) {
      act(() => callbacks.at(-1)!.error?.({ ...error, code }));
    }
    const state = JSON.parse(host.textContent ?? "{}");
    expect(state.loading).toBe(false);
    expect(state.request).toBeNull();
    expect(state.location).toBeNull();
    expect(state.error).toBe(mode === "tap" || mode === "crawl" ? message : null);
    expect(state.picker).toBe(mode === "arrival" ? message : null);
    expect(readMapChosenArea()).toEqual(area);
  }
});

it("clears a pan before Near me asks and keeps it cleared after a refusal", () => {
  const view = { center: area.center, zoom: 14, pitch: 38, bearing: 0 };
  rememberMapView("london", view);
  expect(lastMapView("london")).toEqual(view);
  act(() => actions.runNearMe("tap"));
  expect(lastMapView("london")).toBeNull();
  act(() => callbacks[0]!.error?.(error));
  rememberMapView("london", view);
  expect(lastMapView("london")).toBeNull();
});

it.each(["loaded", "slow", "moved by hand"] as const)("frames a new place once, never by the pubs of the old one: %s", (pubs) => {
  vi.useFakeTimers();
  const greenwich = { lat: 51.4847, lng: -0.0039 };
  const oldPubs = [{ id: "walthamstow", latitude: 51.5823, longitude: -0.0129 } as Venue];
  const newPubs = [{ id: "greenwich", latitude: 51.4836, longitude: -0.0072 } as Venue];
  const fitNearby = vi.fn();
  const gestureCameraRef = { current: { active: false, endedAt: null, movementSerial: 1 } };
  const framingOwedRef = { current: false };
  function Camera({ answered }: { answered: boolean }) {
    useNearbyCameraFraming({
      mapReady: true, userLocation: greenwich, pubsPending: !answered, routeLength: 0, requestToken: 1, fitNearby,
      answeredLocation: answered ? greenwich : { lat: 51.5823, lng: -0.0129 },
      venues: answered ? newPubs : oldPubs, framingOwedRef, gestureCameraRef,
    });
    return null;
  }
  try {
    act(() => root.render(createElement(Camera, { answered: false })));
    expect(fitNearby).not.toHaveBeenCalled();
    if (pubs === "moved by hand") gestureCameraRef.current.movementSerial += 1;
    if (pubs === "slow") act(() => vi.runAllTimers());
    act(() => root.render(createElement(Camera, { answered: true })));
    act(() => vi.runAllTimers());
    expect(fitNearby.mock.calls.map(([, venues]) => venues)).toEqual(
      pubs === "loaded" ? [newPubs] : pubs === "slow" ? [[]] : [],
    );
  } finally {
    vi.useRealTimers();
  }
});

it.each(["the first read", "the next press after a failed read", "Try again in the sheet"])("reaches for the pub that only the UK layer holds, with %s", async (from) => {
  const swanley = { lat: 51.3975, lng: 0.1735 };
  const cottonMill = { pubs: [{ id: "cotton-mill", lat: 51.3953, lng: 0.1761 }] };
  const answers = from === "the first read" ? [cottonMill] : [null, cottonMill];
  watchAround.mockReset().mockImplementation((_place, _city, tell) => { tell(answers.shift()); return () => {}; });
  const fitNearby = vi.fn();
  const listed = [{ id: "far-pub", latitude: 51.42, longitude: 0.1 } as Venue];
  const refs = { framingOwedRef: { current: false }, gestureCameraRef: { current: { active: false, endedAt: null, movementSerial: 1 } } };
  function Camera({ press = swanley }) {
    useNearbyCameraFraming({ mapReady: true, cityId: "london", userLocation: press, answeredLocation: press, routeLength: 0, requestToken: 1, venues: listed, fitNearby, ...refs });
    return null;
  }
  await act(async () => root.render(createElement(Camera)));
  await vi.waitFor(() => expect(fitNearby).toHaveBeenCalledOnce());
  if (answers.length) {
    expect(nearestPlace(swanley, fitNearby.mock.calls[0]![1])?.km).toBeGreaterThan(5);
    await act(async () => from === "Try again in the sheet" ? watchAround.mock.calls[0]![2](cottonMill) : root.render(createElement(Camera, { press: { ...swanley } })));
    await vi.waitFor(() => expect(fitNearby).toHaveBeenCalledTimes(2));
  }
  expect(nearestPlace(swanley, fitNearby.mock.lastCall![1])?.km).toBeLessThan(0.4);
});

it.each([0.05, 0.3, 2.3, 3.5, 4.6])("holds the person and a nearest pub %s km away in the open map of a phone", (km) => {
  const location = { lat: 51.33, lng: 0.09 };
  const viewport = { width: 390, height: 844 };
  const band = mapVisibleBand({ height: 844, topInset: 150, coverTop: null, bottomInset: 190 });
  // At the lowest zoom that draws pins, a phone is too narrow for the longest walk east or west.
  for (const [north, east] of [[1, 0], [-1, 0], ...(km < 4 ? [[0, 1], [0, -1]] : [])] as [number, number][]) {
    const pub = { lat: location.lat + north * km / 111.19, lng: location.lng + east * km / (111.19 * Math.cos(location.lat * Math.PI / 180)) };
    const { center, zoom, offset } = nearMeCameraFrame({ location, nearest: { km, ...pub }, viewport, band });
    const world = 512 * 2 ** zoom;
    const mercator = (lat: number) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
    for (const { lat, lng } of [location, pub]) {
      const x = viewport.width / 2 + offset[0] + (lng - center[0]) / 360 * world;
      const y = viewport.height / 2 + offset[1] + (mercator(lat) - mercator(center[1])) * world;
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(viewport.width);
      expect(y).toBeGreaterThan(band.top);
      expect(y).toBeLessThan(band.bottom);
    }
  }
});

const at = (latitude: number, longitude: number) => ({ ...position, coords: { ...position.coords, latitude, longitude } });

it.each(["tap", "crawl"] as const)("a %s in another of our cities opens that city's map, which answers once from the same place", (mode) => {
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  act(() => callbacks[0]!.success(at(53.7965, -1.5478)));
  expect(push).toHaveBeenCalledExactlyOnceWith(mode === "crawl" ? "/map/leeds?stops=4" : "/map/leeds");
  expect(pendingRequest).toBeNull();
  for (const answers of [true, false]) {
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(Probe, { cityId: "leeds" })));
    expect(pendingRequest?.location).toEqual(answers ? { lat: 53.7965, lng: -1.5478 } : undefined);
    if (answers) expect(pendingRequest).toMatchObject(mode === "crawl" ? { kind: "crawl", stopCount: 4 } : { kind: "map", mode: "tap" });
  }
  expect([callbacks.length, push.mock.calls.length]).toEqual([1, 1]);
});

it.each([
  ["tap", "Use my location", false],
  ["tap", "Near me", true],
  ["crawl", "Pubs near me", false],
] as const)("says that the city did not load when the browser had to open its page again after a %s on “%s”", async (mode, button, phone) => {
  vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }));
  act(() => mode === "crawl" ? actions.startNearbyCrawl() : actions.runNearMe(mode));
  act(() => callbacks[0]!.success(at(53.7965, -1.5478)));
  act(() => root.unmount());
  // The browser starts the page again: every module is new, and only the tab's storage is left.
  vi.resetModules();
  const { useNearMeRequests: useReopened } = await import("@/components/map/pubmap/useNearMeRequests");
  const setNearbyError = vi.fn();
  const [none, openPlanning] = [() => {}, vi.fn()];
  function Leeds() {
    useReopened({
      cityId: "leeds", stopCount: 4, answeredLocation: null, invalidatePrivateCamera: none, setNearbyError, setNearbyLoading: none,
      setUserLocation: none, setNearbyRequestToken: none, setPendingNearMeRequest: none, openChooseAreaRef: useRef(none), openPlanning,
      replaceRoute: () => false,
    });
    return null;
  }
  for (const says of [[[`Leeds didn’t load the first time. Press “${button}” again.`]], []]) {
    setNearbyError.mockClear();
    root = createRoot(host);
    act(() => root.render(createElement(Leeds)));
    expect(setNearbyError.mock.calls).toEqual(says);
    if (says.length) act(() => root.unmount());
  }
  expect(openPlanning).toHaveBeenCalledTimes(mode === "crawl" ? 1 : 0);
});

it("forgets the place when another map opens first", () => {
  act(() => actions.runNearMe("tap"));
  act(() => callbacks[0]!.success(at(53.7965, -1.5478)));
  for (const cityId of ["bristol", "leeds"] as const) {
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(Probe, { cityId })));
    expect(pendingRequest).toBeNull();
  }
});

it("a map that opens again on its own does not send the person to another city", () => {
  act(() => actions.runNearMe("resume"));
  act(() => callbacks[0]!.success(at(53.7965, -1.5478)));
  expect(push).not.toHaveBeenCalled();
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ error: null, location: null, loading: false, request: null });
});

it("says that the map covers the UK only, and moves nothing, for a person in Dublin", () => {
  act(() => actions.runNearMe("tap"));
  act(() => callbacks[0]!.success(at(53.3498, -6.2603)));
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ error: "You are outside the UK. This map covers UK pubs only.", location: null, loading: false, request: null });
  expect(push).not.toHaveBeenCalled();
});
