// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const getCurrentPosition = vi.fn();
const onUseLocation = vi.fn();
const onChooseArea = vi.fn();
let host: HTMLDivElement;
let root: Root;

/** Opens the map as a fresh page in this tab. Without `state` the browser cannot say. */
async function openMap(state?: PermissionState | "rejects", path = "/map") {
  vi.resetModules();
  const query = state && (async () => {
    if (state === "rejects") throw new TypeError("geolocation");
    return { state, addEventListener() {} };
  });
  vi.stubGlobal("navigator", { userAgent: "test", geolocation: { getCurrentPosition }, permissions: query && { query } });
  window.history.replaceState(null, "", path);
  const { default: CitySuggestBanner } = await import("@/components/map/CitySuggestBanner");
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(<CitySuggestBanner onUseLocation={onUseLocation} onChooseArea={onChooseArea} />));
}
const button = (name: string) => [...host.querySelectorAll("button")]
  .find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent)?.trim() === name);
const press = (name: string) => act(async () => button(name)!.click());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  delete (window as { __pubmaxMapLocationExposed?: boolean }).__pubmaxMapLocationExposed;
  window.sessionStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([undefined, "rejects", "prompt"] as const)("offers location and waits for the tap when the permission is %s", async (state) => {
  // An answer to the first-visit card never silences a later visit.
  window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  await openMap(state);
  expect(getCurrentPosition).not.toHaveBeenCalled();
  await press("Use my location");
  expect(onUseLocation).toHaveBeenCalledOnce();
  expect(host.childElementCount).toBe(0);
});

it("keeps quiet after Not now for this visit, then asks on the next one", async () => {
  await openMap("prompt");
  await press("Not now");
  await openMap("prompt");
  expect(host.childElementCount).toBe(0);

  vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
  await openMap("prompt");
  expect(button("Use my location")).toBeDefined();
});

it("offers an area, not a dead button, when the browser blocks location", async () => {
  await openMap("denied");
  expect(button("Use my location")).toBeUndefined();
  await press("Choose an area");
  expect(onChooseArea).toHaveBeenCalledOnce();
});

it.each([["granted", "/map"], ["prompt", "/map?sel=venue-1"]] as const)("asks nothing with %s on %s", async (state, path) => {
  await openMap(state, path);
  expect(host.childElementCount).toBe(0);
});

it.each([["timed out", true], ["was granted", false]] as const)("after a request that %s, the next visit in the same page asks again: %s", async (outcome, asksAgain) => {
  await openMap();
  const { mapLocationWasExposed, requestCurrentPosition } = await import("@/lib/mapLocationExposure");
  getCurrentPosition.mockImplementationOnce((found, failed) => outcome === "timed out" ? failed({ code: 3 }) : found({ coords: {} }));
  await act(async () => requestCurrentPosition(() => {}, () => {}));
  expect(host.childElementCount).toBe(0);

  vi.setSystemTime(Date.now() + 7 * 60 * 60 * 1000);
  await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
  expect(button("Use my location") !== undefined).toBe(asksAgain);
  expect(mapLocationWasExposed()).toBe(true);
});
