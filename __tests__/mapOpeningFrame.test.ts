// @vitest-environment jsdom
import type * as maplibregl from "maplibre-gl";
import { afterEach, expect, it, vi } from "vitest";

import { holdOpeningFrame } from "@/components/map/canvas/openingFrame";

afterEach(() => vi.unstubAllGlobals());

const VIEW = { center: [-0.1276, 51.5072], zoom: 12, pitch: 0 } as const;

function builtMap() {
  const listeners = new Map<string, Set<() => void>>();
  const on = (type: string, run: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(run);
  };
  const map = {
    on,
    once: on,
    off: (type: string, run: () => void) => listeners.get(type)?.delete(run),
    getCenter: () => ({ lng: VIEW.center[0], lat: VIEW.center[1] }),
    getZoom: () => VIEW.zoom,
    getPitch: () => VIEW.pitch,
    getBearing: () => 0,
    getPadding: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
  const say = (type: string) => [...(listeners.get(type) ?? [])].forEach((run) => run());
  return { map: map as unknown as maplibregl.Map, say };
}

// A browser keeps a media query alive while it has a listener, and the listener holds the map.
it("leaves no media query listening once the map is removed", () => {
  const listening = new Set<() => void>();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: (_: string, run: () => void) => listening.add(run),
    removeEventListener: (_: string, run: () => void) => listening.delete(run),
  }));
  const { map, say } = builtMap();

  holdOpeningFrame(map, VIEW, VIEW);
  expect(listening.size).toBe(1);

  say("remove");
  expect(listening.size).toBe(0);
});
