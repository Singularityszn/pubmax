import * as maplibregl from "maplibre-gl";

import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

// MapLibre 6 is ESM-only. Its worker imports a sibling shared module, which
// Next's asset URL transform does not emit beside the worker. The copy step
// `npm run dev` and `npm run build` start with preserves that pair under one same-origin public path.
maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);

// The worker module is the last read before the first pin. Asked for at
// `new Map`, it queues behind the style's reads. Off a map route, a canvas
// warmed on intent leaves the pool to the first map.
export function startMapWorkersOnMapRoute(pathname = globalThis.location?.pathname): void {
  if (pathname !== "/map" && !pathname?.startsWith("/map/")) return;
  maplibregl.prewarm();
}
