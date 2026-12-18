// The browser's `maplibre-gl` (aliased in next.config.mjs). The engine is one
// native module at a versioned public URL, so the map document can start it
// before the app's JavaScript and both hold the same instance: a map the
// document built is a map the canvas can adopt (components/map/canvas/bootMap.ts).
import { MAPLIBRE_ENGINE_URL } from "@/lib/maplibreWorkerAssets";

type Engine = typeof import("maplibre-gl");

const holder = globalThis as typeof globalThis & { __pubmaxMapEngine?: Promise<Engine> };

const engine = await (holder.__pubmaxMapEngine ??= import(
  /* webpackIgnore: true */ /* turbopackIgnore: true */ MAPLIBRE_ENGINE_URL
) as Promise<Engine>);

export const {
  Map,
  Marker,
  NavigationControl,
  LngLat,
  LngLatBounds,
  MercatorCoordinate,
  setWorkerUrl,
  prewarm,
  clearPrewarmedResources,
} = engine;
