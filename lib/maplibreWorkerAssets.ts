// The MapLibre 6 ESM and worker modules, named once.
//
// MapLibre 6 is ESM-only and its worker is a module that STATICALLY IMPORTS a
// sibling shared module (`maplibre-gl-shared.mjs`). Next's asset URL transform
// does not emit that sibling beside the worker, so the main ESM bundle and both
// worker files are copied into public/vendor/maplibre/<version> by
// scripts/copy_maplibre_worker.mjs (npm run prepare:maplibre-worker). The
// version in the path makes each URL immutable (next.config.mjs) and cache-first
// in the service worker (public/sw.js).

const MAPLIBRE_VENDOR_DIR = `/vendor/maplibre/${process.env.NEXT_PUBLIC_MAPLIBRE_VERSION}`;

/** The versioned MapLibre 6 browser ESM module shared by early boot and React. */
export const MAPLIBRE_ESM_URL = `${MAPLIBRE_VENDOR_DIR}/maplibre-gl.mjs`;

/** The worker module MapLibre is told to spawn. */
export const MAPLIBRE_WORKER_URL = `${MAPLIBRE_VENDOR_DIR}/maplibre-gl-worker.mjs`;

/** The shared module imported by the MapLibre worker. */
export const MAPLIBRE_SHARED_URL = `${MAPLIBRE_VENDOR_DIR}/maplibre-gl-shared.mjs`;
