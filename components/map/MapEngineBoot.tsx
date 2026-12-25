import { OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { MAX_MAP_PIXEL_RATIO, SOFTWARE_RENDERER } from "@/components/map/canvas/webgl";
import { MAP_OPENING_PREVIEW_CAMERA, MAP_OPENING_PREVIEW_DONE_MARK } from "@/lib/mapOpeningPreview";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import { MAP_STYLES } from "@/lib/mapBasemapStyles";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_SHARED_URL, MAPLIBRE_WORKER_URL, mapOpeningPubsUrl } from "@/lib/maplibreWorkerAssets";
import { readMapEngineBootSource } from "@/lib/themeInit.server";
import { MAP_LINK_TAG } from "@/lib/mapLinkTags";
import { PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";

const source = readMapEngineBootSource();

// Inline on the static map document so the engine starts before app scripts.
export default function MapEngineBoot({ ground }: { ground: OpeningGround }) {
  const config = {
    engine: MAPLIBRE_ENGINE_URL,
    shared: MAPLIBRE_SHARED_URL,
    worker: MAPLIBRE_WORKER_URL,
    view: MAP_OPENING_PREVIEW_CAMERA,
    phonePadding: PHONE_OPENING_PADDING,
    maxPixelRatio: MAX_MAP_PIXEL_RATIO,
    softwareRenderer: SOFTWARE_RENDERER.source,
    attribution: OSM_ATTRIBUTION,
    streets: ground,
    styles: MAP_STYLES,
    doneMark: MAP_OPENING_PREVIEW_DONE_MARK,
    pubs: mapOpeningPubsUrl(MAP_DATA_REVISION),
    linkTag: MAP_LINK_TAG.source,
  };
  return <script data-config={JSON.stringify(config)} dangerouslySetInnerHTML={{ __html: source }} />;
}
