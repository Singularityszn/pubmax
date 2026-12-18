import type * as maplibregl from "maplibre-gl";

import {
  DONUT_CASING_PX,
  DONUT_FIGURE_MAX_LENGTH,
  DONUT_CAPTION_SCALE,
  donutFigureFontSize,
  DONUT_OUTER_RADIUS_LARGE,
  DONUT_OUTER_RADIUS_SMALL,
  DONUT_RING_PX,
  DONUT_SMALL_FROM_ZOOM,
} from "@/lib/donutClusterGeometry";
import { CLUSTER_PRICE_NONE, CLUSTER_RADIUS_PX } from "@/lib/mapClusterSource";
import {
  CLUSTER_COUNT_BADGE_FILTER,
  CLUSTER_COUNT_CAPTION_EXPR,
  CLUSTER_FIGURE_EXPR,
  CLUSTER_PRICE_KEY_PROPERTY,
  clusterLabelExpr,
} from "./filters";
import { withAlpha, type Tokens } from "./tokens";

// THE CLUSTER DISCS, AS DATA: how the `pubs` source clusters and what its four
// cluster layers paint. The scene adds them (./buildScene.ts), and the map
// document adds the same ones before the app's JavaScript arrives
// (components/map/MapEngineBoot.tsx), so the two cannot disagree. Everything
// here is a plain MapLibre specification: no map, no DOM.

// The features the GL cluster disc and its count draw. Desktop donuts read the
// same set and swap these layers' filter rather than their visibility: below
// PIN_MIN_ZOOM they are the only layers on the `pubs` source, and MapLibre
// unloads a source whose every layer is hidden.
export const CLUSTER_FILTER: maplibregl.FilterSpecification = ["has", "point_count"];

// A cluster disc is one size per zoom band, not one per count: it answers
// "where is the cheap pint", so its figure is the price and the count is the
// small caption under it. 44px up to the last whole zoom the source clusters
// below the street band, 36px from CLUSTER_DISC_SMALL_FROM_ZOOM on, where the
// discs thin out and a smaller one keeps the street under it readable. These
// are the OUTER radii, casing included.
export const CLUSTER_MAX_RADIUS_PX = DONUT_OUTER_RADIUS_LARGE;
export const CLUSTER_MIN_RADIUS_PX = DONUT_OUTER_RADIUS_SMALL;
export const CLUSTER_DISC_SMALL_FROM_ZOOM = DONUT_SMALL_FROM_ZOOM;
// The hairline of ink round the outside, so the disc edges against every
// basemap tone whatever its band ring is, and the ring that sits inside it.
export const CLUSTER_CASING_PX = DONUT_CASING_PX;
export const CLUSTER_RING_PX = DONUT_RING_PX;
/** The disc figure's text size in px on a disc this size: the donut's own fit
 *  rule, stepped on the figure's length so a long price stays inside the ring. */
const clusterFigureSizeExpr = (outer: number): maplibregl.ExpressionSpecification => {
  const stops: number[] = [];
  for (let length = 2; length <= DONUT_FIGURE_MAX_LENGTH; length++) {
    stops.push(length, donutFigureFontSize(length, outer));
  }
  return ["step", ["length", CLUSTER_FIGURE_EXPR], donutFigureFontSize(1, outer), ...stops];
};
/** The count caption's text size in px, which is also the em its offset is in. */
const CLUSTER_COUNT_BADGE_SIZE_PX = 10;

// `clusters` / `cluster-count` resting paint. Named because the entrance ramp
// (PubMapCanvas) fades from 0 up to exactly these values and must restore them.
export const CLUSTER_FILL_OPACITY = 0.98;
export const CLUSTER_STROKE_OPACITY = 1;

// Collision padding, in pixels, added around the cluster count's text box. A
// circle layer contributes NOTHING to MapLibre's collision index, so without
// this the disc is invisible to placement and neighbouring labels (landmark
// names, basemap POIs) happily land on top of it. Padding the figure's box out
// from its half-height to the widest disc's outer radius makes the whole
// marker reserve its space, even when the longest figure has stepped down.
// A priced disc's label is two lines ("from" over the figure), so the half
// height it is padded from is that block's, at MapLibre's 1.2em line height.
export const CLUSTER_LABEL_HALF_HEIGHT_EM = ((1 + DONUT_CAPTION_SCALE) * 1.2) / 2;
/** How far below a disc's centre its "n pubs" caption starts: just past the
 *  box its own figure reserves, so the caption collides with its neighbours
 *  and never with its own disc. */
export function clusterCaptionTopPx(outer: number): number {
  const ownBox =
    CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(1, outer) + CLUSTER_COLLISION_PADDING;
  return Math.max(outer + 2, Math.ceil(ownBox) + 1);
}
export const CLUSTER_COLLISION_PADDING =
  CLUSTER_MAX_RADIUS_PX -
  CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(DONUT_FIGURE_MAX_LENGTH, CLUSTER_MAX_RADIUS_PX);

/** How the `pubs` source gathers its points: everything but its data. */
export function pubsClusterOptions(clusterMaxZoom: number) {
  return {
    cluster: true,
    // Mobile-first density: aggregate nearby venues into fewer, calmer
    // clusters, wide enough apart that two discs never touch on a phone.
    clusterRadius: CLUSTER_RADIUS_PX,
    // Clustering survives past the pin floor on purpose — see the
    // PIN_MIN_ZOOM / CLUSTER_MAX_ZOOM note at the top of this file. A dense
    // pocket keeps its disc through z13 while roomier pubs already resolve
    // to their own pins, which is what keeps a UK-wide source legible.
    clusterMaxZoom,
    // M5 — per-cluster price-band mix for the donut markers
    // (components/map/canvas/donutClusters.ts). b0..b3 mirror priceBucket()
    // in lib/mapGeoJson.ts: cheap / average / expensive / no price, in the same
    // order and colours as the legend and the pin fill. The cuts are
    // lib/priceBand.ts's city terciles, DERIVED into
    // public/data/price_bands/thresholds.json and never typed here, so this
    // comment names the bands rather than restating a figure that moves
    // every time the prices are rebuilt. Accumulated by supercluster itself,
    // so no client-side aggregation pass is needed.
    // s0..s3 are the SAME count over the Spoons value lens's own band
    // (`spoonsBucket`, stamped by lib/mapGeoJson.ts and absent while the lens is
    // off), because a donut wearing units bands under a note about price
    // bands is the map key defect drawn as a ring. Both sets accumulate here
    // because `clusterProperties` is create-time only: which one the donut
    // reads is decided per cluster in donutClusters.ts, from the counts
    // themselves.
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
      // The cheapest sayable price inside the cluster, which is the figure
      // its disc prints. `clusterPrice` is stamped by lib/mapGeoJson.ts only where
      // the pin itself would print the same number, and a pub that says
      // nothing contributes CLUSTER_PRICE_NONE so the `min` has a value to
      // start from; a cluster still at that figure prints its count.
      minPrice: ["min", ["coalesce", ["get", "clusterPrice"], CLUSTER_PRICE_NONE]],
      // The same cheapest figure with its own pub's band in the last digit
      // (filters.ts, CLUSTER_PRICE_KEY_PROPERTY), so the figure can wear the
      // ink of ITS band and never the colour of the crowd round it.
      minPriceKey: CLUSTER_PRICE_KEY_PROPERTY,
    },
  } satisfies Partial<maplibregl.GeoJSONSourceSpecification>;
}

/** The colours a cluster disc is drawn in. */
export type ClusterInk = {
  /** The casing, the count and "from". */
  ink: string;
  disc: string;
  ring: string;
  /** The halo that keeps a figure off the ring. */
  halo: string;
  band: readonly [string, string, string];
};

type ClusterTokens = Pick<Tokens, "ink" | "inkDeep" | "panelRaised" | "line" | "bandInk">;

/** `fade` makes a colour see-through: the scene's tokens are hex, the document's are CSS. */
export function clusterInk(tokens: ClusterTokens, dark: boolean, fade = withAlpha): ClusterInk {
  return {
    ink: dark ? tokens.ink : tokens.inkDeep,
    disc: tokens.panelRaised,
    ring: tokens.line,
    halo: fade(tokens.panelRaised, 0.75),
    band: tokens.bandInk,
  };
}

/** The layer that prints a disc's figure: the one a painted price is read from. */
export const CLUSTER_FIGURE_LAYER = "cluster-count";

/** The four cluster layers, in the order the scene adds them. */
export function clusterLayers(ink: ClusterInk, textFont: string[]): maplibregl.LayerSpecification[] {
  // A cluster is a neutral paper disc that reads "from" its cheapest price, in
  // that price's band ink, with the count under it.
  const discRadius = (outer: number) => outer - CLUSTER_CASING_PX - CLUSTER_RING_PX;
  const clusterRadiusByZoom = (casing: boolean): maplibregl.ExpressionSpecification => [
    "step",
    ["zoom"],
    casing ? CLUSTER_MAX_RADIUS_PX : discRadius(CLUSTER_MAX_RADIUS_PX),
    CLUSTER_DISC_SMALL_FROM_ZOOM,
    casing ? CLUSTER_MIN_RADIUS_PX : discRadius(CLUSTER_MIN_RADIUS_PX),
  ];
  const captionOffset = (outer: number): [number, number] => [
    0,
    Number((clusterCaptionTopPx(outer) / CLUSTER_COUNT_BADGE_SIZE_PX).toFixed(3)),
  ];
  return [
    {
      id: "clusters-casing",
      type: "circle",
      source: "pubs",
      filter: CLUSTER_FILTER,
      paint: {
        "circle-color": ink.ink,
        "circle-radius": clusterRadiusByZoom(true),
        "circle-opacity": CLUSTER_FILL_OPACITY,
        "circle-opacity-transition": { duration: 0, delay: 0 },
      },
    },
    {
      id: "clusters",
      type: "circle",
      source: "pubs",
      filter: CLUSTER_FILTER,
      paint: {
        // The GL disc. Desktop normally replaces these circles with DOM discs
        // drawn to the same design (donutClusters.ts); phones and large cluster
        // sets keep this layer. The ring is NEUTRAL, the `--line` hairline, and
        // carries no band. Radius does not carry density: the count is under it.
        "circle-color": ink.disc,
        "circle-stroke-color": ink.ring,
        "circle-stroke-width": CLUSTER_RING_PX,
        "circle-stroke-opacity": CLUSTER_STROKE_OPACITY,
        "circle-radius": clusterRadiusByZoom(false),
        "circle-opacity": CLUSTER_FILL_OPACITY,
        // The entrance ramp fades these in from 0 (PubMapCanvas); a transition
        // here would fight those per-frame writes exactly like the pin ramp's.
        "circle-opacity-transition": { duration: 0, delay: 0 },
        "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
      },
    },
    // Added BEFORE the figure layer on purpose: MapLibre places the higher
    // layer first, so with this one under it every figure is already in the
    // collision index when a caption asks for room, and the caption gives way.
    // The count, as "n pubs" just under the disc, once the disc is wearing a
    // price: the figure stays the claim and the count reads after it, the way
    // the desktop disc's label says "from £4.85 · 12 pubs". A disc with no price
    // prints its count in the middle instead and wears nothing here.
    // Just clear of the disc's own reserved box (the figure pads out to the
    // rim), so the caption collides with its NEIGHBOURS and never its own disc.
    {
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
        // Where a neighbouring disc stands in the way the caption drops: the
        // figure is the claim and the count may give way to it, never cover it.
        "text-allow-overlap": false,
        "text-padding": 0,
        "text-ignore-placement": false,
      },
      paint: {
        "text-color": ink.ink,
        "text-halo-color": ink.disc,
        "text-halo-width": 2,
        "text-opacity": 1,
        "text-opacity-transition": { duration: 0, delay: 0 },
      },
    },
    {
      id: CLUSTER_FIGURE_LAYER,
      type: "symbol",
      source: "pubs",
      filter: CLUSTER_FILTER,
      layout: {
        "text-field": clusterLabelExpr(ink.ink, ink.band),
        "text-font": textFont,
        "text-size": [
          "step",
          ["zoom"],
          clusterFigureSizeExpr(CLUSTER_MAX_RADIUS_PX),
          CLUSTER_DISC_SMALL_FROM_ZOOM,
          clusterFigureSizeExpr(CLUSTER_MIN_RADIUS_PX),
        ],
        "text-letter-spacing": 0.01,
        // A disc without its number is worse than a tight fit, so the figure
        // always draws - but it is NOT invisible to placement: its padded box
        // (CLUSTER_COLLISION_PADDING reaches the disc edge) is what makes every
        // other label on the map, ours and the basemap's, keep off the disc.
        "text-allow-overlap": true,
        "text-ignore-placement": false,
        "text-padding": CLUSTER_COLLISION_PADDING,
        // The cheaper disc wins a contested spot. A disc with no price sorts
        // last, because a count is the weaker answer to this map's question.
        "symbol-sort-key": ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE],
      },
      paint: {
        "text-color": ink.ink,
        "text-halo-color": ink.halo,
        "text-halo-width": 1,
        "text-opacity": 1,
        "text-opacity-transition": { duration: 0, delay: 0 },
      },
    },
  ];
}
