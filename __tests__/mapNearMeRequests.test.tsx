// @vitest-environment jsdom

import { act, createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useNearbyCameraFraming } from "@/components/map/canvas/useMapCamera";
import { useNearMeRequests, type PendingNearMeRequest } from "@/components/map/pubmap/useNearMeRequests";
import { currentCameraRequestToken } from "@/lib/cameraIntent";
import { watchCurrentPosition } from "@/lib/mapLocationExposure";
import { readMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import type { CityId } from "@/lib/cities";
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

it.each([["crawl", "/map/leeds?stops=4"], ["map", "/map/leeds"]] as const)("keeps the map and its own route until the reader agrees to a %s in another city", (kind, address) => {
  ownRoute = true;
  act(() => kind === "crawl" ? actions.startNearbyCrawl() : actions.showNearbyMap());
  act(() => callbacks[0]!.success({ ...position, coords: { ...position.coords, latitude: 53.79965, longitude: -1.54912 } }));
  expect(push).not.toHaveBeenCalled();
  expect(JSON.parse(host.textContent ?? "{}")).toMatchObject({ request: null, loading: false });
  act(() => ask!());
  expect(push).toHaveBeenCalledExactlyOnceWith(address);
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

it("every running watch lets go before a new watch and before each press, and starts again after it", async () => {
  const steps: string[] = [];
  const request = vi.spyOn(navigator.geolocation, "getCurrentPosition").mockImplementation(() => { steps.push("ask"); });
  const watch = (name: string) => ({
    watchPosition: (success: PositionCallback) => { steps.push(`${name} on`); success(position); return 1; },
    clearWatch: () => { steps.push(`${name} off`); },
  });
  const stops = ["dot", "share"].map((name) => watchCurrentPosition(() => {}, null, {}, watch(name)));
  await Promise.resolve();
  expect(steps.splice(0)).toEqual(["dot on", "dot off", "share on", "dot on"]);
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
  { code: 1, message: "Location is blocked. Pick an area, or allow it in your browser settings." },
  { code: 2, message: "Couldn't find your location. Check your signal or pick an area." },
  { code: 3, message: "Couldn't get your location. Try again or pick an area." },
  { code: null, message: "This browser can't share your location. Pick an area." },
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
