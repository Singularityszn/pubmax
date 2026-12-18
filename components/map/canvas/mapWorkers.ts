import * as maplibregl from "maplibre-gl";

import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

// MapLibre 6 is ESM-only. Its worker imports a sibling shared module, which
// Next's asset URL transform does not emit beside the worker. The copy step
// `npm run dev` and `npm run build` start with preserves that pair under one same-origin public path.
maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);
if (
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(max-width: 640px), (pointer: coarse)").matches &&
  typeof maplibregl.setWorkerCount === "function"
) {
  maplibregl.setWorkerCount(1);
}

let prewarmed = false;

// The worker module is the last read before the first pin. Asked for at
// `new Map`, it queues behind the style's reads. Off a map route, a canvas
// warmed on intent leaves the pool to the first map.
export function startMapWorkersOnMapRoute(): void {
  const pathname = globalThis.location?.pathname;
  if (pathname !== "/map" && !pathname?.startsWith("/map/")) return;
  maplibregl.prewarm();
  prewarmed = true;
}

// The prewarm holds the pool past `map.remove()`. Releasing it there lets a
// Retry after a worker that never loaded start fresh workers.
export function releaseMapWorkers(): void {
  if (!prewarmed) return;
  prewarmed = false;
  maplibregl.clearPrewarmedResources();
}
