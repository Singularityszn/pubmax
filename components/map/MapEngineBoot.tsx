import { OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { MAX_MAP_PIXEL_RATIO, SOFTWARE_RENDERER } from "@/components/map/canvas/webgl";
import { MAP_OPENING_PREVIEW_CAMERA, MAP_OPENING_PREVIEW_DONE_MARK } from "@/lib/mapOpeningPreview";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import { EXPECTED_MAP_DATA_REVISION, MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_SHARED_URL, MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";
import { readMapEngineBootSource } from "@/lib/themeInit.server";
import { PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";

const source = readMapEngineBootSource();

// Inline on the static map document so the engine starts before app scripts.
export default function MapEngineBoot({ ground, core }: { ground: OpeningGround; core: string | undefined }) {
  if (!core) return null;
  const config = {
    engine: MAPLIBRE_ENGINE_URL,
    shared: MAPLIBRE_SHARED_URL,
    worker: MAPLIBRE_WORKER_URL,
    view: MAP_OPENING_PREVIEW_CAMERA,
    padding: PHONE_OPENING_PADDING,
    maxPixelRatio: MAX_MAP_PIXEL_RATIO,
    softwareRenderer: SOFTWARE_RENDERER.source,
    attribution: OSM_ATTRIBUTION,
    streets: ground,
    doneMark: MAP_OPENING_PREVIEW_DONE_MARK,
    core,
    revision: EXPECTED_MAP_DATA_REVISION,
    pubs: `/vendor/maplibre/${process.env.NEXT_PUBLIC_MAPLIBRE_VERSION}/opening-pubs.mjs?v=${encodeURIComponent(MAP_DATA_REVISION)}`,
  };
  return <script data-config={JSON.stringify(config)} dangerouslySetInnerHTML={{ __html: source }} />;
}
