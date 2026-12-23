// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { adoptBootMap, afterOpeningPubs } from "@/components/map/canvas/bootMap";
import { MAP_OPENING_PREVIEW_CAMERA as opening } from "@/lib/mapOpeningPreview";

afterEach(() => { vi.unstubAllGlobals(); });

function start(phone = true) {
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
  vi.stubGlobal("__pubmaxMapBoot", { host, map, controller: new AbortController(), picture: new Image() });
  const options = { ...opening, center: [...opening.center] as [number, number], container: document.createElement("div") };
  return { map, host, options };
}

it("keeps a phone pan and gives the app the same map", () => {
  const { map, host, options } = start();
  const adopted = adoptBootMap(options);
  expect(adopted).not.toBeNull();
  expect(adopted?.map).toBe(map);
  expect(adopted?.moved).toBe(true);
  expect(host.parentElement).toBe(options.container);
  expect(map.remove).not.toHaveBeenCalled();
});

it.each([
  { reason: "wide screen", phone: false, overrides: {} },
  { reason: "low-power retry", phone: true, overrides: { canvasContextAttributes: { powerPreference: "low-power" } } },
  { reason: "different starting view", phone: true, overrides: { zoom: opening.zoom + 1 } },
] as const)("discards the phone map for a $reason", ({ phone, overrides }) => {
  const { map, options } = start(phone);
  expect(adoptBootMap({ ...options, ...overrides })).toBeNull();
  expect(map.remove).toHaveBeenCalledOnce();
});

it("leaves the document's map alone until its pubs are on screen", async () => {
  start();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
  const boot = (window as unknown as { __pubmaxMapBoot: { pubsDrawn?: Promise<void> } }).__pubmaxMapBoot;
  const construct = vi.fn();
  afterOpeningPubs(construct);
  expect(construct).toHaveBeenCalledOnce();

  let drawn = () => {};
  boot.pubsDrawn = new Promise((resolve) => { drawn = resolve; });
  construct.mockClear();
  afterOpeningPubs(construct);
  afterOpeningPubs(() => { throw new Error("a cancelled wait ran"); })();
  drawn();
  await boot.pubsDrawn;
  expect(construct).not.toHaveBeenCalled();
  while (frames.length) frames.shift()?.(0);
  expect(construct).toHaveBeenCalledOnce();
});
