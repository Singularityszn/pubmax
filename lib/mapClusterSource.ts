// The clustering the map's `pubs` source is created with, and the paint
// rules of its cluster layers. ONE source for both readers: the scene the app
// builds (components/map/canvas/buildScene.ts, via materializeClusterPaint) and
// the pre-hydration early map (public/map-early-boot.js, which reads the same
// spec serialized into the /map document by app/map/page.tsx). The opening
// preview reads the same figures on the server, so they live in a leaf that
// pulls no scene in.

import type * as maplibregl from "maplibre-gl";

import {
  DONUT_CAPTION_SCALE,
  DONUT_CASING_PX,
  DONUT_FIGURE_MAX_LENGTH,
  DONUT_OUTER_RADIUS_LARGE,
  DONUT_OUTER_RADIUS_SMALL,
  DONUT_RING_PX,
  DONUT_SMALL_FROM_ZOOM,
  donutFigureFontSize,
} from "@/lib/donutClusterGeometry";

/**
 * Last zoom at which the pubs source still aggregates (MapLibre clusters up to
 * AND INCLUDING this value). See the PIN_MIN_ZOOM note in buildScene.ts.
 */
export const CLUSTER_MAX_ZOOM = 13;

// Supercluster grouping radius in screen pixels: two diameters of the widest
// cluster disc this scene draws (CLUSTER_MAX_RADIUS_PX, ring and casing
// included). The radius spaces the discs on the ground, and the map opens
// tilted, which draws the far ones closer together on screen while each disc
// keeps its size. One diameter of margin let them overlap there.
export const CLUSTER_RADIUS_PX = 88;

/**
 * What a cluster's `minPrice` reads when none of its pubs says a price. The
 * reduce in the source's clusterProperties is a `min`, which has no "nothing"
 * to start from, so a silent pub contributes this instead and a cluster still
 * at this figure prints its count.
 */
export const CLUSTER_PRICE_NONE = 9999;

/**
 * What a cluster's `minPriceKey` reads when none of its pubs says a price: past
 * every real key, and 9 in its last digit, which is no band.
 */
export const CLUSTER_PRICE_KEY_NONE = 99_999_999;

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

// `clusters` / `cluster-count` resting paint. Named because the entrance ramp
// (PubMapCanvas) fades from 0 up to exactly these values and must restore them.
export const CLUSTER_FILL_OPACITY = 0.98;
export const CLUSTER_STROKE_OPACITY = 1;

/** The count caption's text size in px, which is also the em its offset is in. */
export const CLUSTER_COUNT_BADGE_SIZE_PX = 10;

// Collision padding, in pixels, added around the cluster count's text box. A
// circle layer contributes NOTHING to MapLibre's collision index, so without
// this the disc is invisible to placement and neighbouring labels (landmark
// names, basemap POIs) happily land on top of it. Padding the figure's box out
// from its half-height to the widest disc's outer radius makes the whole
// marker reserve its space, even when the longest figure has stepped down.
// A priced disc's label is two lines ("from" over the figure), so the half
// height it is padded from is that block's, at MapLibre's 1.2em line height.
export const CLUSTER_LABEL_HALF_HEIGHT_EM = ((1 + DONUT_CAPTION_SCALE) * 1.2) / 2;
export const CLUSTER_COLLISION_PADDING =
  CLUSTER_MAX_RADIUS_PX -
  CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(DONUT_FIGURE_MAX_LENGTH, CLUSTER_MAX_RADIUS_PX);

/** How far below a disc's centre its "n pubs" caption starts: just past the
 *  box its own figure reserves, so the caption collides with its neighbours
 *  and never with its own disc. */
export function clusterCaptionTopPx(outer: number): number {
  const ownBox =
    CLUSTER_LABEL_HALF_HEIGHT_EM * donutFigureFontSize(1, outer) + CLUSTER_COLLISION_PADDING;
  return Math.max(outer + 2, Math.ceil(ownBox) + 1);
}

// The features the GL cluster disc and its count draw. Desktop donuts read the
// same set and swap these layers' filter rather than their visibility: below
// PIN_MIN_ZOOM they are the only layers on the `pubs` source, and MapLibre
// unloads a source whose every layer is hidden.
export const CLUSTER_FILTER: maplibregl.FilterSpecification = ["has", "point_count"];

/** The disc's radius at each zoom, casing or the paper disc inside it. */
function clusterRadiusByZoom(casing: boolean): maplibregl.ExpressionSpecification {
  const discRadius = (outer: number) => outer - CLUSTER_CASING_PX - CLUSTER_RING_PX;
  return [
    "step",
    ["zoom"],
    casing ? CLUSTER_MAX_RADIUS_PX : discRadius(CLUSTER_MAX_RADIUS_PX),
    CLUSTER_DISC_SMALL_FROM_ZOOM,
    casing ? CLUSTER_MIN_RADIUS_PX : discRadius(CLUSTER_MIN_RADIUS_PX),
  ];
}

/**
 * A cluster disc's figure: the CHEAPEST price any pub inside it says, written
 * the way a pin writes one (`formatPinPriceLabel` in lib/mapGeoJson.ts: always
 * pounds and pence), or the count where no pub
 * in it says a price. The twin of that function, because a cluster label is a
 * claim exactly as a pin tag is and the two must never disagree on a figure.
 */
export const CLUSTER_FIGURE_EXPR: maplibregl.ExpressionSpecification = (() => {
  const minPrice: maplibregl.ExpressionSpecification = [
    "coalesce",
    ["get", "minPrice"],
    CLUSTER_PRICE_NONE,
  ];
  const pence: maplibregl.ExpressionSpecification = ["round", ["*", minPrice, 100]];
  const pounds: maplibregl.ExpressionSpecification = ["/", pence, 100];
  return [
    "case",
    ["<", minPrice, CLUSTER_PRICE_NONE],
    [
      "concat",
      "£",
      ["number-format", pounds, { locale: "en-GB", "min-fraction-digits": 2, "max-fraction-digits": 2 }],
    ],
    ["to-string", ["get", "point_count_abbreviated"]],
  ];
})();

/** The disc figure's text size in px on a disc this size: the donut's own fit
 *  rule, stepped on the figure's length so a long price stays inside the ring. */
function clusterFigureSizeExpr(outer: number): maplibregl.ExpressionSpecification {
  const stops: number[] = [];
  for (let length = 2; length <= DONUT_FIGURE_MAX_LENGTH; length++) {
    stops.push(length, donutFigureFontSize(length, outer));
  }
  return ["step", ["length", CLUSTER_FIGURE_EXPR], donutFigureFontSize(1, outer), ...stops];
}

/**
 * The cheapest sayable price inside a cluster AND the band of the pub that says
 * it, in one number a supercluster `min` can carry: pence × 10 + band. The min
 * of these is the cheapest figure (a tie goes to the cheaper band), and its
 * last digit is that pub's band, so the figure can wear its OWN band's ink
 * rather than the colour of whatever band is commonest round it (owner
 * decision 16 Oct 2026). A pub with no figure contributes the "none" key.
 */
export const CLUSTER_PRICE_KEY_PROPERTY: maplibregl.ExpressionSpecification = [
  "min",
  [
    "case",
    ["has", "clusterPrice"],
    [
      "+",
      ["*", ["round", ["*", ["get", "clusterPrice"], 100]], 10],
      ["min", ["coalesce", ["get", "bucket"], 3], 3],
    ],
    CLUSTER_PRICE_KEY_NONE,
  ],
];

/** The band (0..2) of the cluster's cheapest figure, or 3 and up for none. */
const CLUSTER_FIGURE_BAND_EXPR: maplibregl.ExpressionSpecification = [
  "%",
  ["coalesce", ["get", "minPriceKey"], CLUSTER_PRICE_KEY_NONE],
  10,
];

const clusterHasFigure: maplibregl.ExpressionSpecification = [
  "<",
  ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE],
  CLUSTER_PRICE_NONE,
];

/**
 * A cluster disc's words (owner decision 16 Oct 2026): "from" over the
 * cheapest figure, the figure in its OWN band's ink, on a neutral disc. Where
 * no pub inside says a price the disc prints its count, in ink. The count of a
 * priced disc rides under it on `cluster-count-badge`, so the whole reads
 * "from £4.85 · 12 pubs" the way the desktop donut's label says it
 * (`clusterLabelText`, lib/donutClusterGeometry.ts).
 */
export function clusterLabelExpr(
  ink: string,
  bandInk: readonly [string, string, string],
): maplibregl.ExpressionSpecification {
  return [
    "case",
    clusterHasFigure,
    [
      "format",
      "from",
      { "font-scale": DONUT_CAPTION_SCALE, "text-color": ink },
      "\n",
      {},
      CLUSTER_FIGURE_EXPR,
      {
        "text-color": [
          "match",
          CLUSTER_FIGURE_BAND_EXPR,
          0,
          bandInk[0],
          1,
          bandInk[1],
          2,
          bandInk[2],
          ink,
        ],
      },
    ],
    ["format", ["to-string", ["get", "point_count_abbreviated"]], { "text-color": ink }],
  ] as unknown as maplibregl.ExpressionSpecification;
}

/** The words under a priced disc: its pub count. */
export const CLUSTER_COUNT_CAPTION_EXPR: maplibregl.ExpressionSpecification = [
  "concat",
  ["to-string", ["get", "point_count_abbreviated"]],
  " pubs",
];

/**
 * The count that rides UNDER a disc once the disc is wearing a price, so the
 * figure stays the claim and the count never takes its place.
 */
export const CLUSTER_COUNT_BADGE_FILTER: maplibregl.FilterSpecification = [
  "all",
  ["has", "point_count"],
  clusterHasFigure,
];

/**
 * The `clusterProperties` the `pubs` source is created with. M5 — per-cluster
 * price-band mix for the donut markers (components/map/canvas/donutClusters.ts).
 * b0..b3 mirror priceBucket() in lib/mapGeoJson.ts: cheap / average / expensive
 * / no price, in the same order and colours as the legend and the pin fill.
 * s0..s3 are the SAME counts over the Spoons value lens's own band
 * (`spoonsBucket`, stamped by lib/mapGeoJson.ts and absent while the lens is
 * off). Both sets accumulate here because `clusterProperties` is create-time
 * only: which one the donut reads is decided per cluster in donutClusters.ts.
 * `minPrice` is the cheapest sayable price inside the cluster (its disc prints
 * it); `minPriceKey` is CLUSTER_PRICE_KEY_PROPERTY, so the figure can wear the
 * ink of ITS band and never the colour of the crowd round it.
 */
export const CLUSTER_SOURCE_PROPERTIES = {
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
} satisfies Record<string, maplibregl.ExpressionSpecification>;

/** The colours a materialized cluster layer set needs, by slot name. */
export type ClusterPaintColors = {
  textInk: string;
  panelRaised: string;
  halo: string;
  line: string;
  bandInk: readonly [string, string, string];
};

const CLUSTER_PAINT_LAYER_IDS = ["clusters-casing", "clusters", "cluster-count-badge", "cluster-count"] as const;
export { CLUSTER_PAINT_LAYER_IDS };

function captionOffset(outer: number): [number, number] {
  return [0, Number((clusterCaptionTopPx(outer) / CLUSTER_COUNT_BADGE_SIZE_PX).toFixed(3))];
}

// The cluster layers as data, their colours left as "@slot" names for
// materializeClusterPaint to fill. Everything here must stay JSON: the /map
// document serializes this template for the pre-hydration early map, so a
// function or an undefined anywhere would silently strip a rule from that
// copy. __tests__/mapClusterPaintSpec.test.ts holds it to that.
const CLUSTER_PAINT_TEMPLATE = [
  {
    id: "clusters-casing",
    type: "circle",
    source: "pubs",
    filter: CLUSTER_FILTER,
    paint: {
      "circle-color": "@textInk",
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
      "circle-color": "@panelRaised",
      "circle-stroke-color": "@line",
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
  {
    // Added BEFORE the figure layer on purpose: MapLibre places the higher
    // layer first, so with this one under it every figure is already in the
    // collision index when a caption asks for room, and the caption gives way.
    id: "cluster-count-badge",
    type: "symbol",
    source: "pubs",
    filter: CLUSTER_COUNT_BADGE_FILTER,
    layout: {
      "text-field": CLUSTER_COUNT_CAPTION_EXPR,
      "text-font": [],
      "text-size": CLUSTER_COUNT_BADGE_SIZE_PX,
      "text-anchor": "top",
      "text-offset": [
        "step",
        ["zoom"],
        ["literal", captionOffset(CLUSTER_MAX_RADIUS_PX)],
        CLUSTER_DISC_SMALL_FROM_ZOOM,
        ["literal", captionOffset(CLUSTER_MIN_RADIUS_PX)],
      ],
      // Where a neighbouring disc stands in the way the caption drops: the
      // figure is the claim and the count may give way to it, never cover it.
      "text-allow-overlap": false,
      "text-padding": 0,
      "text-ignore-placement": false,
    },
    paint: {
      "text-color": "@textInk",
      "text-halo-color": "@panelRaised",
      "text-halo-width": 2,
      "text-opacity": 1,
      "text-opacity-transition": { duration: 0, delay: 0 },
    },
  },
  {
    id: "cluster-count",
    type: "symbol",
    source: "pubs",
    filter: CLUSTER_FILTER,
    layout: {
      "text-field": clusterLabelExpr("@textInk", ["@bandInk0", "@bandInk1", "@bandInk2"]),
      "text-font": [],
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
      "text-color": "@textInk",
      "text-halo-color": "@halo",
      "text-halo-width": 1,
      "text-opacity": 1,
      "text-opacity-transition": { duration: 0, delay: 0 },
    },
  },
] as const;

function substituteColors(node: unknown, colors: Record<string, string>): unknown {
  if (typeof node === "string") {
    if (node.charCodeAt(0) !== 64 /* @ */) return node;
    const value = colors[node.slice(1)];
    return value === undefined ? node : value;
  }
  if (Array.isArray(node)) return node.map((item) => substituteColors(item, colors));
  if (node !== null && typeof node === "object") {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, substituteColors(value, colors)]),
    );
  }
  return node;
}

/**
 * The cluster layers with their colours filled, in paint order. The JSON
 * round-trip both copies the template (a caller may hand a layer to MapLibre,
 * which mutates it) and keeps every value serializable, which is the contract
 * the early map's copy of the same template relies on.
 */
export function materializeClusterPaint(
  colors: ClusterPaintColors,
  textFont: readonly string[],
): maplibregl.LayerSpecification[] {
  const layers = JSON.parse(JSON.stringify(CLUSTER_PAINT_TEMPLATE)) as Array<{
    layout?: Record<string, unknown>;
  }>;
  const resolved = substituteColors(layers, {
    textInk: colors.textInk,
    panelRaised: colors.panelRaised,
    halo: colors.halo,
    line: colors.line,
    bandInk0: colors.bandInk[0],
    bandInk1: colors.bandInk[1],
    bandInk2: colors.bandInk[2],
  }) as typeof layers;
  for (const layer of resolved) {
    if (layer.layout) layer.layout["text-font"] = [...textFont];
  }
  return resolved as unknown as maplibregl.LayerSpecification[];
}

/**
 * The same spec the early map runs before hydration (public/map-early-boot.js):
 * the source's creation fields and the layer template, JSON-clean so the /map
 * document can inline it. app/map/page.tsx serializes it; materializeClusterPaint
 * above is the app's own reader of the same rules.
 */
export const CLUSTER_BOOT_SPEC = {
  cluster: true,
  generateId: true,
  clusterMaxZoom: CLUSTER_MAX_ZOOM,
  clusterRadius: CLUSTER_RADIUS_PX,
  clusterProperties: CLUSTER_SOURCE_PROPERTIES,
  layers: CLUSTER_PAINT_TEMPLATE,
} as const;
