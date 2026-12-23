import type * as maplibregl from "maplibre-gl";

import { iconId, SELECTED_PILL_ICON_KEY_PREFIX } from "@/lib/mapIcons";

import type { SceneCtx } from "./buildScene";
import { PIN_MIN_ZOOM } from "./pinZoom";

// The selected UK base pub. One with a price wears the same inverted pill as a
// selected curated pub, over every other pin, because its own small symbol
// yields to its neighbours and left an empty ring. One with no price keeps the
// ring round its pin.

const PILL_LAYER = "uk-base-pill-selected";
const RING_LAYER = "uk-base-selected";

/** The unbanded pill an estimate wears. */
const NEUTRAL_BUCKET = 3;

const HAS_PRICE_LABEL: maplibregl.ExpressionSpecification = [
  "any", ["has", "spoonsLabel"], ["has", "listedPriceLabel"], ["has", "estimateLabel"],
];

function selectedPillFilter(selectedId: string): maplibregl.ExpressionSpecification {
  return ["all", ["==", ["get", "id"], selectedId], HAS_PRICE_LABEL];
}

export function ukBaseRingFilter(selectedId: string): maplibregl.ExpressionSpecification {
  return ["all", ["==", ["get", "id"], selectedId], ["!", HAS_PRICE_LABEL]];
}

/** Built after the curated pins, so it is placed first and they make room for it. */
export function buildUkBaseSelectedPill(
  ctx: SceneCtx,
  textSize: maplibregl.ExpressionSpecification,
  fitPadding: [number, number, number, number],
) {
  const { tokens, dark, textFont, addLayerOnce, selectedId } = ctx;
  addLayerOnce({
    id: PILL_LAYER,
    type: "symbol",
    source: "uk-base",
    minzoom: PIN_MIN_ZOOM,
    filter: selectedPillFilter(selectedId),
    layout: {
      "icon-image": [
        "concat",
        iconId("pill", SELECTED_PILL_ICON_KEY_PREFIX),
        ["to-string", ["coalesce", ["get", "spoonsBucket"], ["get", "listedPriceBucket"], NEUTRAL_BUCKET]],
      ],
      "icon-text-fit": "both",
      "icon-text-fit-padding": fitPadding,
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-padding": 2,
      "text-field": ["coalesce", ["get", "spoonsLabel"], ["get", "listedPriceLabel"], ["get", "estimateLabel"], ""],
      "text-font": textFont,
      "text-size": textSize,
      "text-letter-spacing": 0.01,
      "text-allow-overlap": true,
      "text-ignore-placement": false,
      "text-padding": 0,
    },
    paint: { "text-color": dark ? tokens.inkDeep : tokens.paper },
  });
}

/**
 * For the filters that move with the selection. MapLibre checks a new filter against a copy of
 * the whole style, and one tap on a pin sets a dozen. These hold only our own expression and an id.
 */
export const UNCHECKED = { validate: false } as const;

export function selectUkBasePin(map: maplibregl.Map, selectedId: string) {
  if (map.getLayer(RING_LAYER)) map.setFilter(RING_LAYER, ukBaseRingFilter(selectedId), UNCHECKED);
  if (map.getLayer(PILL_LAYER)) map.setFilter(PILL_LAYER, selectedPillFilter(selectedId), UNCHECKED);
}
