import {
  CLUSTER_FIGURE_LAYER,
  clusterInk,
  clusterLayers,
  pubsClusterOptions,
} from "@/components/map/canvas/clusterLayers";
import { CLUSTER_COUNT_BADGE_FILTER } from "@/components/map/canvas/filters";
import { CLUSTER_TOKENS_AS_CSS, OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { MAX_MAP_PIXEL_RATIO } from "@/components/map/canvas/webgl";
import { MAP_LABEL_FONT } from "@/lib/mapBasemapStyles";
import { CLUSTER_MAX_ZOOM } from "@/lib/mapClusterSource";
import { MAP_OPENING_PREVIEW_CAMERA, MAP_OPENING_PREVIEW_DONE_MARK } from "@/lib/mapOpeningPreview";
import type { MapOpeningLayers } from "@/lib/mapOpeningPreview.server";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";
import { PRICED_PIN_PAINTED_EVENT } from "@/lib/performanceMarks";
import { readMapEngineBootSource } from "@/lib/themeInit.server";
import { PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";

const source = readMapEngineBootSource();

// The document's map draws the discs the scene draws: the same source options
// and the same four layers (components/map/canvas/clusterLayers.ts), with the
// theme's colours left as CSS for the browser to resolve.
const cssFade = (colour: string, alpha: number) => `${colour} / ${alpha}`;
const clusterOptions = pubsClusterOptions(CLUSTER_MAX_ZOOM);
const discLayers = (dark: boolean) => clusterLayers(clusterInk(CLUSTER_TOKENS_AS_CSS, dark, cssFade), [MAP_LABEL_FONT]);

/** Every feature property an expression in `value` reads. */
function propertiesRead(value: unknown, into = new Set<string>()): Set<string> {
  if (!Array.isArray(value)) return into;
  if ((value[0] === "get" || value[0] === "has") && typeof value[1] === "string") into.add(value[1]);
  for (const item of value) propertiesRead(item, into);
  return into;
}

/** A pub as the cluster rules need it: where it is, and only what they read. */
function clusterPoint(feature: GeoJSON.Feature, read: ReadonlySet<string>): GeoJSON.Feature {
  const properties = Object.fromEntries(Object.entries(feature.properties ?? {}).filter(([name]) => read.has(name)));
  return { type: "Feature", geometry: feature.geometry, properties };
}

/**
 * Starts the map engine from the document on a cold first phone visit
 * (public/map-engine-boot.js). The script rides in the document: as a file of
 * its own it waited behind the app's scripts for its place on a phone's link.
 * It holds no constant and no paint rule of its own: the camera, the padding,
 * the discs and the names it shares with the canvas are read here. Only the
 * prerendered map document renders it, whose policy allows an inline script
 * without a nonce.
 */
export default function MapEngineBoot({ layers: { ground, pubs } }: { layers: MapOpeningLayers }) {
  if (!ground) return null;
  const read = propertiesRead(Object.values(clusterOptions.clusterProperties));
  const config = {
    engine: MAPLIBRE_ENGINE_URL,
    worker: MAPLIBRE_WORKER_URL,
    view: MAP_OPENING_PREVIEW_CAMERA,
    padding: PHONE_OPENING_PADDING,
    maxPixelRatio: MAX_MAP_PIXEL_RATIO,
    attribution: OSM_ATTRIBUTION,
    streets: ground,
    doneMark: MAP_OPENING_PREVIEW_DONE_MARK,
    revealEvent: MAP_PIN_REVEAL_EVENT,
    pins: {
      source: { type: "geojson", ...clusterOptions, data: { type: "FeatureCollection", features: pubs.map((pub) => clusterPoint(pub, read)) } },
      layers: { light: discLayers(false), dark: discLayers(true) },
      figures: CLUSTER_FIGURE_LAYER,
      priced: CLUSTER_COUNT_BADGE_FILTER,
      paintedMark: PRICED_PIN_PAINTED_EVENT,
    },
  };
  return <script data-config={JSON.stringify(config)} dangerouslySetInnerHTML={{ __html: source }} />;
}
