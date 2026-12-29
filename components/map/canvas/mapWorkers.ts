import * as maplibregl from "maplibre-gl";

import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

// MapLibre 6 is ESM-only. Its worker imports a sibling shared module, which
// Next's asset URL transform does not emit beside the worker. The copy step
// `npm run dev` and `npm run build` start with preserves that pair under one same-origin public path.
maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);

let prewarmed = false;

// Like the opening document, fill the cache without claiming a worker. If
// navigation stops before a map mounts, no map.remove() would release it.
export function warmMapWorkerScript(): void {
  if (prewarmed || typeof fetch !== "function") return;
  void fetch(MAPLIBRE_WORKER_URL, { mode: "same-origin" })
    .then((response) => response.blob())
    .catch(() => {});
}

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
