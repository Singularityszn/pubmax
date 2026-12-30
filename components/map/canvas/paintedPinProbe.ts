import type * as maplibregl from "maplibre-gl";

import { IE_BASE_ID_PREFIX, UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import { readMinPrice } from "@/lib/donutClusterGeometry";
import { lngLatOf } from "@/lib/geo";
import { PUB_FIRST_LAYERS, resolveClickHit } from "./clickHitPriority";
import { beginPubHitProbeTrace, finishPubHitProbeTrace, pubHitTrace, recordPubHitProbe } from "./pubHitTrace";

// A browser test cannot ask a canvas where its pins are, so it used to guess:
// a grid of taps across the map, hoping one landed on a pin before the scan
// gave up. Under worker contention it did not, and the guess read as a
// product defect. This publishes the one answer a tap needs - the viewport
// point of each pub mark the map is drawing RIGHT NOW - so the tap lands on a
// mark because a mark is known to be there.
//
// Clusters are answered beside pins because the map opens with the pubs
// gathered: the way to a pin is to open a cluster, and a test that has to
// find that cluster by touch is back to guessing.
//
// The probe reads the live map and stores nothing, so it can never name a
// mark the map has stopped drawing. A returned point has cleared three gates:
//   1. the mark survived symbol collision (queryRenderedFeatures over the
//      viewport returns placed symbols only, so an unpainted mark is absent);
//   2. the projected centre is on the map canvas; symbol pins also pass a
//      point re-query, which means the click router in `interactions.ts`
//      resolves a pub there rather than a landmark card;
//   3. nothing in the app chrome or in a MapLibre control covers it, so the
//      map - not a topbar button or the map credit - receives the tap.
const PAINTED_MAP_PROBE_KEY = "__pubmaxPaintedMapTapPoints";
// The same answer for the London venue-layer places (a pilot cafe, a
// restaurant). They are not pubs, so they never join the pub answer above,
// which every map spec reads as "a tap here opens a pub".
const PAINTED_LONDON_PLACE_PROBE_KEY = "__pubmaxPaintedLondonPlaceTapPoints";
const PAINTED_ROUTE_PROBE_KEY = "__pubmaxPaintedRouteTapPoints";

/** A pub mark the map is painting, in viewport coordinates a tap can use. */
type PaintedMapTapPoint = {
  /** `pin` opens a venue sheet; `cluster` opens the pubs inside it. */
  kind: "pin" | "cluster";
  priceGbp?: number;
  freshPrice?: boolean;
  id: string;
  x: number;
  y: number;
  /** Where the mark IS, as against where it is being drawn. A gesture moves
   *  the second and must never move the first. */
  lng: number;
  lat: number;
};

/** Loading facts for diagnostics only. This does not decide pin readiness. */
type PaintedMapLoadingState = {
  at: number;
  loaded: boolean;
  styleLoaded: boolean | null;
  tilesLoaded: boolean | null;
  sourceLoaded: Record<string, boolean | null>;
};

/** Reads public MapLibre state without querying features or changing the map. */
function paintedMapLoadingState(map: maplibregl.Map): PaintedMapLoadingState {
  const style = map.getStyle();
  return {
    at: performance.now(),
    loaded: map.loaded(),
    styleLoaded: style ? (map.isStyleLoaded() ?? null) : null,
    tilesLoaded: style ? map.areTilesLoaded() : null,
    sourceLoaded: Object.fromEntries(
      Object.keys(style?.sources ?? {}).sort().map((id) => [id, map.isSourceLoaded(id) ?? null]),
    ),
  };
}

type ProbeWindow = Window & {
  [PAINTED_ROUTE_PROBE_KEY]?: () => PaintedMapTapPoint[];
  [PAINTED_MAP_PROBE_KEY]?: (() => PaintedMapTapPoint[]) & {
    trace?: typeof pubHitTrace;
    state?: () => PaintedMapLoadingState;
    frame?: () => PaintedMapTapPoint[];
    priced?: () => PaintedMapTapPoint[];
  };
  [PAINTED_LONDON_PLACE_PROBE_KEY]?: () => PaintedMapTapPoint[];
};

// The click router treats a pub hit as the winner before every other layer, so
// a point that hits either of these opens the venue sheet.
const PIN_LAYERS = [
  "pubs-price-pill-selected",
  "pubs-point-selected",
  "pubs-price-pill",
  "pubs-point",
  "uk-base-pill-selected",
  "uk-base-point",
  "uk-base-unnamed-point",
] as const;
const LONDON_PLACE_LAYERS = ["coffee-pilot-point", "london-restaurant-point"] as const;
const CLUSTER_LAYER = "clusters";
const PIN_PROBE_OVERVIEW_ZOOM = 12;

function markPrice(feature: maplibregl.MapGeoJSONFeature, kind: PaintedMapTapPoint["kind"]) {
  const price = kind === "cluster" ? readMinPrice(feature.properties)
    : feature.properties?.clusterPrice ?? feature.properties?.listedPriceGbp;
  return typeof price === "number" && price > 0 ? { priceGbp: price } : {};
}

function mapCanvasReceivesTap(
  ownerDocument: Document,
  canvas: HTMLCanvasElement,
  canvasContainer: HTMLElement,
  x: number,
  y: number,
): boolean {
  const view = ownerDocument.defaultView;
  if (!view) return false;
  const stack = ownerDocument.elementsFromPoint(x, y);
  const canvasIndex = stack.indexOf(canvas);
  if (canvasIndex === -1) return false;
  for (const element of stack.slice(0, canvasIndex)) {
    if (!(element instanceof view.Element)) continue;
    if (view.getComputedStyle(element).pointerEvents === "none") continue;
    // Most markers bubble to MapLibre. Discs and held prices handle their own clicks.
    if (canvasContainer.contains(element) && !element.closest(".donut-cluster-marker, .mapHeldPrices button")) continue;
    return false;
  }
  return true;
}

function markId(
  feature: maplibregl.MapGeoJSONFeature,
  kind: PaintedMapTapPoint["kind"],
): string | null {
  const raw = kind === "pin"
    ? feature.properties?.id
    : feature.properties?.cluster_id;
  if (typeof raw === "string") return raw;
  if (typeof raw === "number") return String(raw);
  return null;
}

function ukBaseIdFromFeature(feature: maplibregl.MapGeoJSONFeature): string | null {
  const props = feature.properties;
  if (!props || feature.geometry?.type !== "Point") return null;
  const { id, name } = props;
  if (typeof id !== "string" || (!id.startsWith(UK_BASE_ID_PREFIX) && !id.startsWith(IE_BASE_ID_PREFIX)) || id.length <= 10) return null;
  if (typeof name !== "string" || name.length === 0) return null;
  const lngLat = lngLatOf(feature.geometry.coordinates);
  return lngLat && lngLat.every(Number.isFinite) ? id : null;
}

function pinTargetId(target: NonNullable<ReturnType<typeof resolveClickHit>>): string | null | undefined {
  if (target.kind === "pub" || target.kind === "route") {
    return typeof target.feature.properties?.id === "string" ? target.feature.properties.id : null;
  }
  if (target.kind === "base") return ukBaseIdFromFeature(target.feature);
  if (target.kind === "cafe" || target.kind === "restaurant") {
    const id = target.feature.properties?.id;
    return typeof id === "string" && id.startsWith("venue-osm-") ? id : null;
  }
  return null;
}

function hasFreshPrice(kind: PaintedMapTapPoint["kind"], target: NonNullable<ReturnType<typeof resolveClickHit>>): boolean {
  const properties = target.feature.properties;
  return kind === "pin" && target.kind === "pub" && properties?.aging !== true &&
    properties?.estimated !== true && typeof properties?.priceLabel === "string" &&
    /^[£€]\d+(?:\.\d{2})?(?: |$)/.test(properties.priceLabel);
}

function paintedMapTapPoints(
  map: maplibregl.Map,
  pinLayerIds: readonly string[] = PIN_LAYERS,
  clusterLayerIds: readonly string[] = [CLUSTER_LAYER],
  requireLoaded = true,
  pricedOnly = false,
): PaintedMapTapPoint[] {
  const pinLayers = pinLayerIds.filter((id) => Boolean(map.getLayer(id)));
  const clusterLayers = clusterLayerIds.filter((id) => Boolean(map.getLayer(id)));
  const clickLayers = PUB_FIRST_LAYERS.filter((id) => Boolean(map.getLayer(id)));

  const container = map.getContainer();
  const rect = container.getBoundingClientRect();
  const ownerDocument = container.ownerDocument;
  const canvas = map.getCanvas();
  const canvasContainer = map.getCanvasContainer();

  beginPubHitProbeTrace();
  // Pending source/style updates can replace collision winners between the
  // probe and the physical click even while the camera is stationary.
  if (requireLoaded && !map.loaded()) {
    finishPubHitProbeTrace();
    return [];
  }
  const points: PaintedMapTapPoint[] = [];
  const collect = (
    kind: PaintedMapTapPoint["kind"],
    layers: string[],
    firstOnly = false,
  ) => {
    if (!layers.length) return;
    const seen = new Set<string>();
    for (const feature of map.queryRenderedFeatures({ layers })) {
      if (pricedOnly && !markPrice(feature, kind).priceGbp) continue;
      const id = markId(feature, kind);
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const geometry = feature.geometry;
      if (geometry.type !== "Point") continue;
      const lngLat = lngLatOf(geometry.coordinates);
      if (!lngLat) continue;
      const [lng, lat] = lngLat;
      // No icon-anchor or icon-offset on the pin layers and no circle
      // translate on the cluster layer, so the projected coordinate is the
      // mark's centre (buildScene.ts).
      const point = map.project([lng, lat]);

      const x = rect.left + point.x;
      const y = rect.top + point.y;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      if (!mapCanvasReceivesTap(ownerDocument, canvas, canvasContainer, x, y)) continue;

      const hits = map.queryRenderedFeatures(point, { layers: clickLayers });
      const target = resolveClickHit(hits);
      recordPubHitProbe(point, hits, target?.kind === "pub" ? target.feature : undefined, { x, y });
      if (!target) continue;
      if (kind === "cluster") {
        if (target.kind !== "cluster" || markId(target.feature, kind) !== id || !map.getSource("pubs")) continue;
      } else {
        if (!layers.includes(target.feature.layer.id)) continue;
        if (pinTargetId(target) !== id) continue;
      }

      const freshPrice = hasFreshPrice(kind, target);
      points.push({ kind, id, x, y, lng, lat, ...markPrice(feature, kind), ...(freshPrice ? { freshPrice } : {}) });
      if (firstOnly) return;
    }
  };

  // At the opening zoom, clusters are the only pub marks that can paint. Check
  // them before asking MapLibre for symbol placement: repeated symbol queries
  // during the browser wait can otherwise occupy the render thread and delay
  // the very paint this probe is waiting to observe. At street zoom, retain
  // pin-first ordering because a pin is the shorter route into a venue.
  if (
    typeof map.getZoom === "function" &&
    map.getZoom() < PIN_PROBE_OVERVIEW_ZOOM
  ) {
    collect("cluster", clusterLayers, true);
    if (points.length > 0) {
      finishPubHitProbeTrace();
      return points;
    }
  }

  // Pins first: where a pin and a cluster share a point the router opens the
  // pub, so a caller taking the first point takes the shorter way in.
  collect("pin", pinLayers);
  collect("cluster", clusterLayers);
  finishPubHitProbeTrace();
  return points;
}

/** The painted London venue-layer places, on the deal the pub pins take. */
function paintedLondonPlaceTapPoints(map: maplibregl.Map): PaintedMapTapPoint[] {
  return paintedMapTapPoints(map, LONDON_PLACE_LAYERS, []);
}

/**
 * Publishes {@link paintedMapTapPoints} and {@link paintedLondonPlaceTapPoints}
 * for the browser suite. Unconditional,
 * like the `pubmax:pin-reveal` event beside it: the e2e run exercises a
 * production build, so a development-only hook would not exist where the test
 * needs it. Returns its own removal.
 */
export function installPaintedPinProbe(map: maplibregl.Map): () => void {
  const probeWindow = window as ProbeWindow;
  const priceLayers = (layers: string[]) => layers.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none" && map.getPaintProperty(id, "text-opacity") !== 0);
  probeWindow[PAINTED_MAP_PROBE_KEY] = Object.assign(
    () => paintedMapTapPoints(map),
    {
      trace: pubHitTrace,
      state: () => paintedMapLoadingState(map),
      // The handoff observer needs this painted frame, even when a queued
      // style update makes loaded() false. Click journeys keep the stable gate.
      frame: () => paintedMapTapPoints(map, PIN_LAYERS, [CLUSTER_LAYER], false),
      priced: () => paintedMapTapPoints(map, priceLayers(["pubs-price-pill", "pubs-price-pill-selected"]), priceLayers(["cluster-count"]), false, true),
    },
  );
  probeWindow[PAINTED_LONDON_PLACE_PROBE_KEY] = () => paintedLondonPlaceTapPoints(map);
  probeWindow[PAINTED_ROUTE_PROBE_KEY] = () => paintedMapTapPoints(map, ["route-stops"], [], false).map((point) => ({
    ...point, selected: Boolean(map.getFeatureState({ source: "route-stops", id: point.id }).selected),
  }));
  return () => {
    pubHitTrace.stop();
    delete probeWindow[PAINTED_MAP_PROBE_KEY];
    delete probeWindow[PAINTED_LONDON_PLACE_PROBE_KEY];
    delete probeWindow[PAINTED_ROUTE_PROBE_KEY];
  };
}
