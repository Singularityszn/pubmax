// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { adoptBootMap, afterOpeningPubs } from "@/components/map/canvas/bootMap";
import { MAP_OPENING_PREVIEW_CAMERA as opening } from "@/lib/mapOpeningPreview";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function start(phone = true, wide = !phone) {
  const host = document.createElement("div");
  const map = {
    getCenter: () => ({ lng: opening.center[0] + 0.01, lat: opening.center[1] }),
    getZoom: () => opening.zoom,
    getPitch: () => opening.pitch,
    getBearing: () => opening.bearing,
    resize: vi.fn(),
    setPixelRatio: vi.fn(),
    remove: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
  const boot = { host, wide, map, controller: new AbortController(), picture: new Image() };
  vi.stubGlobal("__pubmaxMapBoot", boot);
  const options = { ...opening, center: [...opening.center] as [number, number], container: document.createElement("div") };
  return { map, host, options, boot };
}

it.each([true, false])("keeps a pan and gives the app the same map (phone: %s)", (phone) => {
  const { map, host, options } = start(phone);
  const adopted = adoptBootMap(options);
  expect(adopted).not.toBeNull();
  expect(adopted?.map).toBe(map);
  expect(adopted?.moved).toBe(true);
  expect(host.parentElement).toBe(options.container);
  expect(map.remove).not.toHaveBeenCalled();
});

it.each([
  { reason: "window that grew past a phone", phone: false, overrides: {} },
  { reason: "low-power retry", phone: true, overrides: { canvasContextAttributes: { powerPreference: "low-power" } } },
  { reason: "different starting view", phone: true, overrides: { zoom: opening.zoom + 1 } },
] as const)("discards the phone map for a $reason", ({ phone, overrides }) => {
  const { map, options } = start(phone, false);
  expect(adoptBootMap({ ...options, ...overrides })).toBeNull();
  expect(map.remove).toHaveBeenCalledOnce();
});

it("keeps the opening map until the ready prices have painted, then constructs only once", async () => {
  vi.useFakeTimers();
  const { boot } = start();
  const paint = Promise.withResolvers<void>();
  Object.assign(boot, { pubsPaint: paint.promise });
  const construct = vi.fn();
  afterOpeningPubs(construct);
  expect(construct).not.toHaveBeenCalled();
  paint.resolve();
  await paint.promise;
  expect(construct).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(construct).toHaveBeenCalledOnce();
});

it("leaves a stalled drawing behind and cancels a wait on unmount", async () => {
  vi.useFakeTimers();
  const { boot } = start();
  const paint = Promise.withResolvers<void>();
  Object.assign(boot, { pubsPaint: paint.promise });
  const unmounted = vi.fn();
  afterOpeningPubs(unmounted)();
  const construct = vi.fn();
  afterOpeningPubs(construct);
  vi.advanceTimersByTime(1000);
  expect(construct).toHaveBeenCalledOnce();
  paint.resolve();
  await paint.promise;
  expect(construct).toHaveBeenCalledOnce();
  expect(unmounted).not.toHaveBeenCalled();
});
