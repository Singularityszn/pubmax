import type * as maplibregl from "maplibre-gl";

import { viewportPricePillLabel } from "@/components/map/canvas/pricePillLabel";
import {
  DONUT_CASING_PX,
  DONUT_FIGURE_MAX_LENGTH,
  donutFigureFontSize,
  DONUT_OUTER_RADIUS_LARGE,
  DONUT_OUTER_RADIUS_SMALL,
  DONUT_RING_PX,
  DONUT_SMALL_FROM_ZOOM,
} from "@/lib/donutClusterGeometry";
import { CLUSTER_PRICE_NONE, CLUSTER_RADIUS_PX } from "@/lib/mapClusterSource";
import {
  iconId,
  PILL_ICON_KEY_PREFIX,
  SELECTED_PILL_ICON_KEY_PREFIX,
} from "@/lib/mapPubIcons";
import {
  CLUSTER_COUNT_BADGE_FILTER,
  CLUSTER_COUNT_CAPTION_EXPR,
  CLUSTER_FIGURE_EXPR,
  CLUSTER_PRICE_KEY_PROPERTY,
  clusterLabelExpr,
  PIN_ICON_SIZE_EXPR,
  PIN_PRICE_LABEL_MIN_ZOOM,
  pinPriceLabelExpr,
  pinSortKeyExpr,
  PRICE_PILL_MIN_ZOOM,
  pricePillFilter,
  pubIconOpacityExpr,
  SELECTED_PIN_PRICE_LABEL_EXPR,
  selectedPinFilter,
  selectedPinIconSizeExpr,
  selectedPricePillFilter,
} from "./filters";
import { PIN_MIN_ZOOM, pubClusterMaxZoom } from "./pinZoom";
import { rememberInitialPubs } from "./sourceData";
import {
  GLOW_BASE_STROKE_OPACITY,
  GLOW_BASE_STROKE_WIDTH,
  GLOW_SELECTED_STROKE_WIDTH,
  type Tokens,
  withAlpha,
} from "./tokens";

export const CLUSTER_FILTER: maplibregl.FilterSpecification = ["has", "point_count"];
export const CLUSTER_MAX_RADIUS_PX = DONUT_OUTER_RADIUS_LARGE;
export const CLUSTER_MIN_RADIUS_PX = DONUT_OUTER_RADIUS_SMALL;
export const CLUSTER_DISC_SMALL_FROM_ZOOM = DONUT_SMALL_FROM_ZOOM;
export const CLUSTER_CASING_PX = DONUT_CASING_PX;
export const CLUSTER_RING_PX = DONUT_RING_PX;

const clusterFigureSizeExpr = (outer: number): maplibregl.ExpressionSpecification => {
  const stops: number[] = [];
  for (let length = 2; length <= DONUT_FIGURE_MAX_LENGTH; length++) {
    stops.push(length, donutFigureFontSize(length, outer));
  }
  return ["step", ["length", CLUSTER_FIGURE_EXPR], donutFigureFontSize(1, outer), ...stops];
};

const CLUSTER_COUNT_BADGE_SIZE_PX = 10;
export const CLUSTER_FILL_OPACITY = 0.98;
export const CLUSTER_STROKE_OPACITY = 1;
export const CLUSTER_LABEL_HALF_HEIGHT_EM = 1.2 / 2;

export const CLUSTER_COLLISION_PADDING =
  CLUSTER_MAX_RADIUS_PX -
  CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(DONUT_FIGURE_MAX_LENGTH, CLUSTER_MAX_RADIUS_PX);

export function clusterCaptionTopPx(outer: number): number {
  const ownBox =
    CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(1, outer) + CLUSTER_COLLISION_PADDING;
  return Math.max(outer + 2, Math.ceil(ownBox) + 1);
}

export const PROVISIONAL_BADGE_OFFSET_PX: [number, number] = [6.5, -8.5];
const PROVISIONAL_BADGE_RADIUS_MIN_PX = 3.2;
export const PROVISIONAL_BADGE_RADIUS_MAX_PX = 4.2;
export const PIN_HALO_ENVELOPE_PX = 15;

export function provisionalBadgePaint(
  tokens: Tokens,
  dark: boolean,
  opacity: number | maplibregl.ExpressionSpecification,
) {
  return {
    "circle-color": tokens.riverBright,
    "circle-radius": [
      "interpolate",
      ["linear"],
      ["zoom"],
      PIN_MIN_ZOOM,
      PROVISIONAL_BADGE_RADIUS_MIN_PX,
      15,
      PROVISIONAL_BADGE_RADIUS_MAX_PX,
    ] as maplibregl.ExpressionSpecification,
    "circle-translate": PROVISIONAL_BADGE_OFFSET_PX,
    "circle-stroke-color": dark ? tokens.inkDeep : tokens.paper,
    "circle-stroke-width": 1.4,
    "circle-opacity": opacity,
    "circle-stroke-opacity": opacity,
  };
}

export const CONFIRMED_BADGE_STROKE_PX = 1.6;
function confirmedBadgePaint(
  tokens: Tokens,
  dark: boolean,
  opacity: number | maplibregl.ExpressionSpecification,
) {
  const dot = provisionalBadgePaint(tokens, dark, opacity);
  return {
    ...dot,
    "circle-color": dot["circle-stroke-color"],
    "circle-stroke-color": tokens.riverBright,
    "circle-stroke-width": CONFIRMED_BADGE_STROKE_PX,
  };
}

export const PIN_PRICE_LABEL_SIZE_EXPR: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  PIN_PRICE_LABEL_MIN_ZOOM,
  9.5,
  16.5,
  11,
];
export const PIN_PRICE_LABEL_OFFSET_EM: [number, number] = [0, 1.2];
const SELECTED_PIN_PRICE_LABEL_OFFSET_EM: [number, number] = [0, 1.45];
export const PIN_PRICE_LABEL_PADDING = 4;
export const PIN_PRICE_LABEL_HALO_WIDTH = 2.1;

export const PIN_PRICE_PILL_TEXT_SIZE_EXPR: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  PIN_PRICE_LABEL_MIN_ZOOM,
  12,
  16.5,
  13,
];
export const SELECTED_PRICE_PILL_SCALE = 1.15;
export const SELECTED_PRICE_PILL_TEXT_SIZE_EXPR: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  PIN_PRICE_LABEL_MIN_ZOOM,
  12 * SELECTED_PRICE_PILL_SCALE,
  16.5,
  13 * SELECTED_PRICE_PILL_SCALE,
];
export const PIN_PRICE_PILL_FIT_PADDING: [number, number, number, number] = [1, 0, 1, 0];

export type PubsSceneCtx = {
  map: maplibregl.Map;
  tokens: Tokens;
  dark: boolean;
  textFont: string[];
  addLayerOnce: (...args: Parameters<maplibregl.Map["addLayer"]>) => void;
  pubsData: GeoJSON.FeatureCollection;
  bandMemberIds: string[];
  bandColor: string;
  selectedId: string;
};

export function buildPubs(ctx: PubsSceneCtx) {
  const { map, tokens, dark, textFont, addLayerOnce, pubsData, bandMemberIds, bandColor, selectedId } = ctx;
  const pillLabel = viewportPricePillLabel(map);
  if (!map.getSource("pubs")) {
    map.addSource("pubs", {
      type: "geojson",
      data: pubsData,
      cluster: true,
      clusterRadius: CLUSTER_RADIUS_PX,
      clusterMaxZoom: pubClusterMaxZoom(pubsData),
      generateId: true,
      clusterProperties: {
        minFairPence: ["min", ["coalesce", ["get", "fairPence"], 2147483647]],
        b0: ["+", ["case", ["==", ["get", "bucket"], 0], 1, 0]],
        b1: ["+", ["case", ["==", ["get", "bucket"], 1], 1, 0]],
        b2: ["+", ["case", ["==", ["get", "bucket"], 2], 1, 0]],
        b3: ["+", ["case", ["==", ["get", "bucket"], 3], 1, 0]],
        s0: ["+", ["case", ["==", ["get", "spoonsBucket"], 0], 1, 0]],
        s1: ["+", ["case", ["==", ["get", "spoonsBucket"], 1], 1, 0]],
        s2: ["+", ["case", ["==", ["get", "spoonsBucket"], 2], 1, 0]],
        s3: ["+", ["case", ["==", ["get", "spoonsBucket"], 3], 1, 0]],
        minPrice: ["min", ["coalesce", ["get", "clusterPrice"], CLUSTER_PRICE_NONE]],
        minPriceKey: CLUSTER_PRICE_KEY_PROPERTY,
      },
    });
    rememberInitialPubs(map, pubsData);
  }
  addLayerOnce({
    id: "pubs-drops-halo",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: ["all", ["!", ["has", "point_count"]], ["get", "drops"]],
    paint: {
      "circle-color": "rgba(0,0,0,0)",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 7, 15, 12],
      "circle-stroke-color": tokens.riverBright,
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 15, 1.6],
      "circle-stroke-opacity": 0.7,
      "circle-blur": 0.15,
    },
  });
  addLayerOnce({
    id: "pubs-whatson-badge",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: ["all", ["!", ["has", "point_count"]], ["has", "whatsOn"]],
    paint: {
      "circle-color": "rgba(0,0,0,0)",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 9, 15, 15],
      "circle-stroke-color": [
        "match",
        ["get", "whatsOn"],
        "quiz", tokens.amber,
        "sport", tokens.riverBright,
        "deal", tokens.brassBright,
        "music", tokens.river,
        tokens.muted,
      ] as maplibregl.ExpressionSpecification,
      "circle-stroke-width": [
        "interpolate",
        ["linear"],
        ["zoom"],
        11,
        ["case", ["get", "whatsOnTimed"], 1.8, 1.3],
        15,
        ["case", ["get", "whatsOnTimed"], 2.8, 2.1],
      ],
      "circle-stroke-opacity": dark ? 0.9 : 0.85,
      "circle-blur": 0.08,
    },
  });
  addLayerOnce({
    id: "band-members-halo",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: [
      "all",
      ["!", ["has", "point_count"]],
      ["in", ["get", "id"], ["literal", bandMemberIds]],
    ],
    paint: {
      "circle-color": "rgba(0,0,0,0)",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 8.5, 15, 14],
      "circle-stroke-color": bandColor,
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 1.6, 15, 2.4],
      "circle-stroke-opacity": dark ? 0.85 : 0.8,
      "circle-blur": 0.1,
    },
  });
  addLayerOnce({
    id: "pubs-point",
    type: "symbol",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": PIN_ICON_SIZE_EXPR,
      "icon-allow-overlap": false,
      "icon-ignore-placement": false,
      "icon-padding": 6,
      "symbol-sort-key": pinSortKeyExpr(selectedId),
      "text-field": pinPriceLabelExpr(selectedId),
      "text-font": textFont,
      "text-size": PIN_PRICE_LABEL_SIZE_EXPR,
      "text-anchor": "top",
      "text-offset": PIN_PRICE_LABEL_OFFSET_EM,
      "text-letter-spacing": 0.01,
      "text-rotate": tokens.priceStampTiltDeg,
      "text-rotation-alignment": "viewport",
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-optional": true,
      "text-padding": PIN_PRICE_LABEL_PADDING,
    },
    paint: {
      "icon-opacity": pubIconOpacityExpr(selectedId),
      "icon-opacity-transition": { duration: 250, delay: 0 },
      "text-color": tokens.pricePlaqueInk,
      "text-halo-color": tokens.pricePlaqueSurface,
      "text-halo-width": PIN_PRICE_LABEL_HALO_WIDTH,
      "text-halo-blur": 0.2,
      "text-opacity": pubIconOpacityExpr(selectedId),
      "text-opacity-transition": { duration: 250, delay: 0 },
    },
  });
  addLayerOnce({
    id: "pubs-price-pill",
    type: "symbol",
    source: "pubs",
    minzoom: PRICE_PILL_MIN_ZOOM,
    filter: pricePillFilter(selectedId, bandMemberIds),
    layout: {
      "icon-image": [
        "concat",
        iconId("pill", PILL_ICON_KEY_PREFIX),
        ["to-string", ["coalesce", ["get", "spoonsBucket"], ["get", "bucket"]]],
      ],
      "icon-text-fit": "both",
      "icon-text-fit-padding": PIN_PRICE_PILL_FIT_PADDING,
      "icon-allow-overlap": false,
      "icon-ignore-placement": false,
      "icon-padding": 2,
      "symbol-sort-key": pinSortKeyExpr(selectedId),
      "text-field": pillLabel,
      "text-font": textFont,
      "text-size": PIN_PRICE_PILL_TEXT_SIZE_EXPR,
      "text-letter-spacing": 0.01,
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-padding": 0,
    },
    paint: {
      "icon-opacity": pubIconOpacityExpr(selectedId),
      "icon-opacity-transition": { duration: 250, delay: 0 },
      "text-color": tokens.ink,
      "text-opacity": pubIconOpacityExpr(selectedId),
      "text-opacity-transition": { duration: 250, delay: 0 },
    },
  });
  addLayerOnce({
    id: "pubs-point-selected",
    type: "symbol",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: selectedPinFilter(selectedId),
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": selectedPinIconSizeExpr(selectedId),
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-padding": 6,
      "text-field": SELECTED_PIN_PRICE_LABEL_EXPR,
      "text-font": textFont,
      "text-size": PIN_PRICE_LABEL_SIZE_EXPR,
      "text-anchor": "top",
      "text-offset": SELECTED_PIN_PRICE_LABEL_OFFSET_EM,
      "text-letter-spacing": 0.01,
      "text-rotate": tokens.priceStampTiltDeg,
      "text-rotation-alignment": "viewport",
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-optional": true,
      "text-padding": PIN_PRICE_LABEL_PADDING,
    },
    paint: {
      "icon-opacity": 1,
      "text-color": dark ? tokens.inkDeep : tokens.paper,
      "text-halo-color": dark ? tokens.ink : tokens.inkDeep,
      "text-halo-width": PIN_PRICE_LABEL_HALO_WIDTH,
      "text-halo-blur": 0.2,
      "text-opacity": 1,
    },
  });
  addLayerOnce({
    id: "pubs-price-pill-selected",
    type: "symbol",
    source: "pubs",
    minzoom: PRICE_PILL_MIN_ZOOM,
    filter: selectedPricePillFilter(selectedId),
    layout: {
      "icon-image": [
        "concat",
        iconId("pill", SELECTED_PILL_ICON_KEY_PREFIX),
        ["to-string", ["coalesce", ["get", "spoonsBucket"], ["get", "bucket"]]],
      ],
      "icon-text-fit": "both",
      "icon-text-fit-padding": PIN_PRICE_PILL_FIT_PADDING,
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-padding": 2,
      "text-field": pillLabel,
      "text-font": textFont,
      "text-size": SELECTED_PRICE_PILL_TEXT_SIZE_EXPR,
      "text-letter-spacing": 0.01,
      "text-allow-overlap": true,
      "text-ignore-placement": false,
      "text-padding": 0,
    },
    paint: {
      "icon-opacity": 1,
      "text-color": dark ? tokens.inkDeep : tokens.paper,
      "text-opacity": 1,
    },
  });
  addLayerOnce({
    id: "pubs-selected-glow",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: selectedPinFilter(selectedId),
    paint: {
      "circle-color": "rgba(0,0,0,0)",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 11, 15, 15],
      "circle-stroke-color": tokens.ink,
      "circle-stroke-width": selectedId ? GLOW_SELECTED_STROKE_WIDTH : GLOW_BASE_STROKE_WIDTH,
      "circle-stroke-opacity": GLOW_BASE_STROKE_OPACITY,
      "circle-stroke-width-transition": { duration: 0, delay: 0 },
      "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
      "circle-blur": 0.22,
    },
  });
  addLayerOnce({
    id: "pubs-selected",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: selectedPinFilter(selectedId),
    paint: {
      "circle-color": "rgba(0,0,0,0)",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 8, 15, 11],
      "circle-stroke-color": tokens.ink,
      "circle-stroke-width": 2.2,
      "circle-stroke-opacity": 0.98,
    },
  });
  addLayerOnce({
    id: "pubs-provisional-badge",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: ["all", ["!", ["has", "point_count"]], ["get", "provisional"]],
    paint: provisionalBadgePaint(
      tokens,
      dark,
      pubIconOpacityExpr(selectedId),
    ),
  });
  addLayerOnce({
    id: "pubs-confirmed-badge",
    type: "circle",
    source: "pubs",
    minzoom: PIN_MIN_ZOOM,
    filter: [
      "all",
      ["!", ["has", "point_count"]],
      ["==", ["get", "standing"], "confirmed"],
    ],
    paint: confirmedBadgePaint(tokens, dark, pubIconOpacityExpr(selectedId)),
  });
  const discRadius = (outer: number) => outer - CLUSTER_CASING_PX - CLUSTER_RING_PX;
  const clusterRadiusByZoom = (casing: boolean): maplibregl.ExpressionSpecification => [
    "step",
    ["zoom"],
    casing ? CLUSTER_MAX_RADIUS_PX : discRadius(CLUSTER_MAX_RADIUS_PX),
    CLUSTER_DISC_SMALL_FROM_ZOOM,
    casing ? CLUSTER_MIN_RADIUS_PX : discRadius(CLUSTER_MIN_RADIUS_PX),
  ];
  addLayerOnce({
    id: "clusters-casing",
    type: "circle",
    source: "pubs",
    filter: CLUSTER_FILTER,
    paint: {
      "circle-color": dark ? tokens.ink : tokens.inkDeep,
      "circle-radius": clusterRadiusByZoom(true),
      "circle-opacity": CLUSTER_FILL_OPACITY,
      "circle-opacity-transition": { duration: 0, delay: 0 },
    },
  });
  addLayerOnce({
    id: "clusters",
    type: "circle",
    source: "pubs",
    filter: CLUSTER_FILTER,
    paint: {
      "circle-color": tokens.panelRaised,
      "circle-stroke-color": tokens.line,
      "circle-stroke-width": CLUSTER_RING_PX,
      "circle-stroke-opacity": CLUSTER_STROKE_OPACITY,
      "circle-radius": clusterRadiusByZoom(false),
      "circle-opacity": CLUSTER_FILL_OPACITY,
      "circle-opacity-transition": { duration: 0, delay: 0 },
      "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
    },
  });
  const captionOffset = (outer: number): [number, number] => [
    0,
    Number((clusterCaptionTopPx(outer) / CLUSTER_COUNT_BADGE_SIZE_PX).toFixed(3)),
  ];
  addLayerOnce({
    id: "cluster-count-badge",
    type: "symbol",
    source: "pubs",
    filter: CLUSTER_COUNT_BADGE_FILTER,
    layout: {
      "text-field": CLUSTER_COUNT_CAPTION_EXPR,
      "text-font": textFont,
      "text-size": CLUSTER_COUNT_BADGE_SIZE_PX,
      "text-anchor": "top",
      "text-offset": [
        "step",
        ["zoom"],
        ["literal", captionOffset(CLUSTER_MAX_RADIUS_PX)],
        CLUSTER_DISC_SMALL_FROM_ZOOM,
        ["literal", captionOffset(CLUSTER_MIN_RADIUS_PX)],
      ] as unknown as maplibregl.ExpressionSpecification,
      "text-allow-overlap": false,
      "text-padding": 0,
      "text-ignore-placement": false,
    },
    paint: {
      "text-color": dark ? tokens.ink : tokens.inkDeep,
      "text-halo-color": tokens.panelRaised,
      "text-halo-width": 2,
      "text-opacity": 1,
      "text-opacity-transition": { duration: 0, delay: 0 },
    },
  });
  addLayerOnce({
    id: "cluster-count",
    type: "symbol",
    source: "pubs",
    filter: CLUSTER_FILTER,
    layout: {
      "text-field": clusterLabelExpr(dark ? tokens.ink : tokens.inkDeep, tokens.bandInk),
      "text-font": textFont,
      "text-size": [
        "step",
        ["zoom"],
        clusterFigureSizeExpr(CLUSTER_MAX_RADIUS_PX),
        CLUSTER_DISC_SMALL_FROM_ZOOM,
        clusterFigureSizeExpr(CLUSTER_MIN_RADIUS_PX),
      ],
      "text-letter-spacing": 0.01,
      "text-allow-overlap": true,
      "text-ignore-placement": false,
      "text-padding": CLUSTER_COLLISION_PADDING,
      "symbol-sort-key": ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE],
    },
    paint: {
      "text-color": dark ? tokens.ink : tokens.inkDeep,
      "text-halo-color": withAlpha(tokens.panelRaised, 0.75),
      "text-halo-width": 1,
      "text-opacity": 1,
      "text-opacity-transition": { duration: 0, delay: 0 },
    },
  });
}
