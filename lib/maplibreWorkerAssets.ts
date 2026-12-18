// The MapLibre 6 worker module, named once.
//
// MapLibre 6 is ESM-only and its worker is a module that STATICALLY IMPORTS a
// sibling shared module (`maplibre-gl-shared.mjs`). Next's asset URL transform
// does not emit that sibling beside the worker, so both files are copied into
// public/vendor/maplibre/<version> by scripts/copy_maplibre_worker.mjs
// (npm run prepare:maplibre-worker), which runs before dev and before every
// build, and components/map/canvas/mapWorkers.ts tells MapLibre to spawn the worker from here. The
// version in the path makes the URL immutable (next.config.mjs).
//
// The /map document preloads this URL. The pool still starts when the canvas
// module runs (`startMapWorkersOnMapRoute`), and elsewhere at the first map.

/** The worker module MapLibre is told to spawn. */
export const MAPLIBRE_WORKER_URL =
  `/vendor/maplibre/${process.env.NEXT_PUBLIC_MAPLIBRE_VERSION}/maplibre-gl-worker.mjs`;
