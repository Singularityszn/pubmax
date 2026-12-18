import { OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { MAX_MAP_PIXEL_RATIO } from "@/components/map/canvas/webgl";
import { MAP_OPENING_PREVIEW_CAMERA, MAP_OPENING_PREVIEW_DONE_MARK } from "@/lib/mapOpeningPreview";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import { EXPECTED_MAP_DATA_REVISION, MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { warmPathsForMapHref } from "@/lib/mapWarmup";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";
import { readMapEngineBootSource } from "@/lib/themeInit.server";
import { PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";

const source = readMapEngineBootSource();

/**
 * Starts the map engine from the document on a cold first phone visit
 * (public/map-engine-boot.js). The script rides in the document: as a file of
 * its own it waited behind the app's scripts for its place on a phone's link.
 * It holds no constant of its own: the camera, the padding and the names it
 * shares with the canvas are read here. Only the prerendered map document
 * renders it, whose policy allows an inline script without a nonce.
 */
export default function MapEngineBoot({ ground }: { ground: OpeningGround }) {
  const config = {
    engine: MAPLIBRE_ENGINE_URL,
    worker: MAPLIBRE_WORKER_URL,
    view: MAP_OPENING_PREVIEW_CAMERA,
    padding: PHONE_OPENING_PADDING,
    maxPixelRatio: MAX_MAP_PIXEL_RATIO,
    attribution: OSM_ATTRIBUTION,
    streets: ground,
    doneMark: MAP_OPENING_PREVIEW_DONE_MARK,
    core: warmPathsForMapHref("/map", { includeOverlays: false }).find((url) => url.includes("venues_slim.core.json")),
    revision: EXPECTED_MAP_DATA_REVISION,
    pubs: `/vendor/maplibre/${process.env.NEXT_PUBLIC_MAPLIBRE_VERSION}/opening-pubs.mjs?v=${encodeURIComponent(MAP_DATA_REVISION)}`,
  };
  return <script data-config={JSON.stringify(config)} dangerouslySetInnerHTML={{ __html: source }} />;
}
