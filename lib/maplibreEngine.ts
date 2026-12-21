// The browser's `maplibre-gl` (aliased in next.config.mjs). The engine is one
// native module at a versioned public URL, so the map document can start it
// before the app's JavaScript and both hold the same instance: a map the
// document built is a map the canvas can adopt (components/map/canvas/bootMap.ts).
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_SHARED_URL } from "@/lib/maplibreWorkerAssets";

type Engine = typeof import("../scripts/lib/maplibreBrowserEntry");

const holder = globalThis as typeof globalThis & { __pubmaxMapEngine?: Promise<Engine> };

async function loadEngine(url: string): Promise<Engine> {
  const pending = holder.__pubmaxMapEngine ??= import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ url
  ) as Promise<Engine>;
  try {
    return await pending;
  } catch (error) {
    if (holder.__pubmaxMapEngine === pending) delete holder.__pubmaxMapEngine;
    throw error;
  }
}

// A client navigation or a smaller map may have no document preload.
if (!holder.__pubmaxMapEngine && MAPLIBRE_SHARED_URL) {
  void import(/* webpackIgnore: true */ /* turbopackIgnore: true */ MAPLIBRE_SHARED_URL).catch(() => {});
}

// A failed module URL can stay in the browser's module map for this document.
const engine = await loadEngine(MAPLIBRE_ENGINE_URL).catch(() => loadEngine(`${MAPLIBRE_ENGINE_URL}?retry=1`));

export const {
  Map,
  Marker,
  NavigationControl,
  LngLat,
  LngLatBounds,
  MercatorCoordinate,
  addProtocol,
  removeProtocol,
  setWorkerUrl,
  prewarm,
  clearPrewarmedResources,
} = engine;
