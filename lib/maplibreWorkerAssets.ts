// A bare next dev has the original package files. The production build also
// writes a content-named directory for the engine and worker's shared code.
const version = `/vendor/maplibre/${process.env.NEXT_PUBLIC_MAPLIBRE_VERSION}`;
const bundle = process.env.NEXT_PUBLIC_MAPLIBRE_BUNDLE;
const dir = bundle ? `${version}/${bundle}` : version;

export const MAPLIBRE_WORKER_URL = `${dir}/maplibre-gl-worker.mjs`;
export const MAPLIBRE_ENGINE_URL = `${dir}/maplibre-gl.mjs`;
export const MAPLIBRE_SHARED_URL = bundle ? `${dir}/common.mjs` : null;

// The file answers one version of the page's boot script. Rename this key and the
// export together when their contract changes, so a cached copy is never misread.
export function mapOpeningPubsUrl(revision: string): string {
  return `${version}/opening-pubs.mjs?baked=${encodeURIComponent(revision)}`;
}
