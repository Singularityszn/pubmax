import * as maplibregl from "maplibre-gl";

import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

// MapLibre 6 is ESM-only. Its worker imports a sibling shared module, which
// Next's asset URL transform does not emit beside the worker. The copy step
// `npm run dev` and `npm run build` start with preserves that pair under one same-origin public path.
maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);

let prewarmed = false;

// The worker module is the last read before the first pin. Asked for at
// `new Map`, it queues behind the style's reads. An intent import can run
// before or after the map shell mounts.
export function startMapWorkersOnMapRoute(): void {
  if (prewarmed) return;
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
