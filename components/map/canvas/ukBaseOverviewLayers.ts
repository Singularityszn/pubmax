import type * as maplibregl from "maplibre-gl";

import { DONUT_OUTER_RADIUS_LARGE, DONUT_OUTER_RADIUS_SMALL, DONUT_RING_PX, donutFigureFontSize } from "@/lib/donutClusterGeometry";
import { lngLatOf } from "@/lib/geo";
import { CLUSTER_PRICE_KEY_NONE, CLUSTER_PRICE_NONE } from "@/lib/mapClusterSource";

import type { SceneCtx } from "./buildScene";
import { clusterLabelExpr } from "./filters";
import { OSM_ATTRIBUTION } from "./tokens";

// The UK base layer below its zoom gate (lib/ukBaseOverview.ts): bubbles for
// named OSM pubs and bars.
//
// A bubble with a listed pint inside reads as a city cluster does: the lowest
// price on the larger disc and the pub count under it. With none it keeps the
// smaller disc and its count, and claims no price. It wears no ink casing, sits under
// every curated layer and stops at the gate, where the real pins take over.

export const UK_BASE_OVERVIEW_SOURCE = "uk-base-overview";
const UK_BASE_OVERVIEW_LAYER = "uk-base-overview";
// clickHitPriority.ts names both layers for taps and the cursor.
const UK_BASE_OVERVIEW_COUNT_LAYER = "uk-base-overview-count";
const UK_BASE_OVERVIEW_CAPTION_LAYER = "uk-base-overview-caption";

/** Grouping radius in screen pixels: two larger discs plus a margin. */
const OVERVIEW_CLUSTER_RADIUS_PX = 52;
const OVERVIEW_OPACITY = 0.85;
const OVERVIEW_COUNT_SIZE_PX = 11;
const OVERVIEW_CAPTION_SIZE_PX = 10;

const HAS_PINT: maplibregl.ExpressionSpecification = ["<", ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE], CLUSTER_PRICE_NONE];
const byPint = (priced: number, unpriced: number): maplibregl.ExpressionSpecification => ["case", HAS_PINT, priced, unpriced];

/** "842", "4.1k", "38k": the count must fit a 36 px disc. */
const OVERVIEW_COUNT_EXPR: maplibregl.ExpressionSpecification = [
  "let",
  "n",
  ["get", "n"],
  [
    "case",
    [">=", ["var", "n"], 10000],
    ["concat", ["number-format", ["/", ["var", "n"], 1000], { "max-fraction-digits": 0 }], "k"],
    [">=", ["var", "n"], 1000],
    ["concat", ["number-format", ["/", ["var", "n"], 1000], { "max-fraction-digits": 1 }], "k"],
    ["to-string", ["var", "n"]],
  ],
];

export function buildUkBaseOverview(ctx: SceneCtx, pinMinZoom: number) {
  const { map, tokens, dark, textFont, addLayerOnce } = ctx;
  if (!map.getSource(UK_BASE_OVERVIEW_SOURCE)) {
    map.addSource(UK_BASE_OVERVIEW_SOURCE, {
      type: "geojson",
      data: ctx.ukBaseOverviewData ?? { type: "FeatureCollection", features: [] },
      attribution: OSM_ATTRIBUTION,
      cluster: true,
      clusterRadius: OVERVIEW_CLUSTER_RADIUS_PX,
      // The last zoom it draws at. From the gate on, the pins are the answer.
      clusterMaxZoom: pinMinZoom - 1,
      clusterProperties: {
        n: ["+", ["get", "n"]],
        minPrice: ["min", ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE]],
        minPriceKey: ["min", ["coalesce", ["get", "minPriceKey"], CLUSTER_PRICE_KEY_NONE]],
      },
    });
  }
  const ink = dark ? tokens.ink : tokens.inkDeep;
  addLayerOnce({
    id: UK_BASE_OVERVIEW_LAYER,
    type: "circle",
    source: UK_BASE_OVERVIEW_SOURCE,
    maxzoom: pinMinZoom,
    paint: {
      // The curated disc's fill and neutral ring without its ink casing: the
      // same family, one step quieter.
      "circle-color": tokens.panelRaised,
      "circle-radius": byPint(DONUT_OUTER_RADIUS_LARGE - DONUT_RING_PX, DONUT_OUTER_RADIUS_SMALL - DONUT_RING_PX),
      "circle-stroke-color": tokens.line,
      "circle-stroke-width": DONUT_RING_PX,
      "circle-opacity": OVERVIEW_OPACITY,
      "circle-stroke-opacity": OVERVIEW_OPACITY,
    },
  });
  // Below the figure layer, so the figures place first and a caption gives way.
  addLayerOnce({
    id: UK_BASE_OVERVIEW_CAPTION_LAYER,
    type: "symbol",
    source: UK_BASE_OVERVIEW_SOURCE,
    maxzoom: pinMinZoom,
    filter: HAS_PINT,
    layout: {
      "text-field": OVERVIEW_COUNT_EXPR,
      "text-font": textFont,
      "text-size": OVERVIEW_CAPTION_SIZE_PX,
      "text-anchor": "top",
      "text-offset": [0, (DONUT_OUTER_RADIUS_LARGE + 2) / OVERVIEW_CAPTION_SIZE_PX],
      "text-padding": 0,
    },
    paint: {
      "text-color": ink,
      "text-halo-color": tokens.panelRaised,
      "text-halo-width": 2,
      "text-opacity": 1,
    },
  });
  addLayerOnce({
    id: UK_BASE_OVERVIEW_COUNT_LAYER,
    type: "symbol",
    source: UK_BASE_OVERVIEW_SOURCE,
    maxzoom: pinMinZoom,
    layout: {
      "text-field": ["case", HAS_PINT, clusterLabelExpr(ink, tokens.bandInk), ["format", OVERVIEW_COUNT_EXPR, {}]] as unknown as maplibregl.ExpressionSpecification,
      "text-font": textFont,
      // "£4.50" or "£10.50", fitted as a city cluster fits its figure.
      "text-size": ["case", [">=", ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE], 10],
        byPint(donutFigureFontSize("£10.50".length, DONUT_OUTER_RADIUS_LARGE), OVERVIEW_COUNT_SIZE_PX),
        donutFigureFontSize("£4.50".length, DONUT_OUTER_RADIUS_LARGE)],
      "text-letter-spacing": 0.01,
      // The figure always draws, and its box padded to the disc's rim keeps
      // basemap labels off the disc, as a curated cluster's figure does.
      "text-allow-overlap": true,
      "text-ignore-placement": false,
      "text-padding": DONUT_OUTER_RADIUS_SMALL - OVERVIEW_COUNT_SIZE_PX / 2,
      "symbol-sort-key": ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE],
    },
    paint: {
      "text-color": ink,
      "text-opacity": byPint(1, OVERVIEW_OPACITY),
    },
  });
}

/**
 * A tap on a bubble zooms in: to where a cluster splits, or to the gate for a
 * single cell, where its pins stream in.
 */
export function zoomIntoUkBaseOverview(
  map: maplibregl.Map,
  feature: maplibregl.MapGeoJSONFeature,
  pinMinZoom: number,
  flyTo: (center: [number, number], zoom: number) => void,
) {
  const center = lngLatOf((feature.geometry as GeoJSON.Point).coordinates);
  if (!center) return;
  const clusterId = feature.properties?.cluster_id;
  const source = map.getSource(UK_BASE_OVERVIEW_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (typeof clusterId !== "number") {
    flyTo(center, pinMinZoom);
    return;
  }
  if (!source) return;
  return source
    .getClusterExpansionZoom(clusterId)
    .then(async (zoom) => {
      if (zoom < pinMinZoom) {
        flyTo(center, zoom);
        return;
      }
      const [member] = await source.getClusterLeaves(clusterId, 1, 0);
      if (member?.geometry.type !== "Point") return;
      const memberCenter = lngLatOf(member.geometry.coordinates);
      if (memberCenter) flyTo(memberCenter, pinMinZoom);
    })
    .catch(() => undefined);
}
