import type * as maplibregl from "maplibre-gl";

import type { Tokens } from "@/components/map/canvas/tokens";

// Every walk on a map is drawn here, the way a maps app draws directions: a
// bright line, its own darker edge, and a casing that parts it from the roads.

const STOPS = [[10, 3.5], [12, 4.5], [14, 6], [16, 8], [18, 11]] as const;

function widthWith(edgePx: number): maplibregl.ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], ...STOPS.flatMap(([zoom, px]) => [zoom, px + edgePx * 2])] as unknown as maplibregl.ExpressionSpecification;
}

const LINE_WIDTH = widthWith(0);
const EDGE_WIDTH = widthWith(1.5);
const CASING_WIDTH = widthWith(3.5);

const DOT_WIDTH: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 14, 3.5, 16, 5, 18, 7];

type DirectionsTokens = Pick<Tokens, "routeLine" | "routeLineEdge" | "routeLineDone" | "paper" | "inkDeep">;

/** `<id>-casing`, `<id>-edge` and `<id>`, bottom first. A walked part is grey and has no edge. */
export function directionsLayers(
  id: string,
  source: string,
  tokens: DirectionsTokens,
  dark: boolean,
  { filter, done = false }: { filter?: maplibregl.FilterSpecification; done?: boolean } = {},
): maplibregl.LineLayerSpecification[] {
  const layer = (suffix: string, colour: string, width: maplibregl.ExpressionSpecification): maplibregl.LineLayerSpecification => ({
    id: `${id}${suffix}`,
    type: "line",
    source,
    ...(filter ? { filter } : {}),
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": colour, "line-width": width },
  });
  return [
    layer("-casing", dark ? tokens.inkDeep : tokens.paper, CASING_WIDTH),
    ...(done ? [] : [layer("-edge", tokens.routeLineEdge, EDGE_WIDTH)]),
    layer("", done ? tokens.routeLineDone : tokens.routeLine, LINE_WIDTH),
  ];
}

/** Small round dots in the route's blue: the last steps from the street to a pub's door, or a walk between rides. */
export function walkDots(id: string, source: string, tokens: DirectionsTokens, filter: maplibregl.FilterSpecification = ["==", ["get", "door"], true]): maplibregl.LineLayerSpecification {
  return {
    id,
    type: "line",
    source,
    filter,
    layout: { "line-cap": "round" },
    paint: { "line-color": tokens.routeLine, "line-width": DOT_WIDTH, "line-dasharray": [0, 1.7] },
  };
}

/** The first basemap label above the roads. A route goes under it, so street names stay readable. */
export function basemapLabelFloor(map: maplibregl.Map): string | undefined {
  const order = map.getLayersOrder();
  const basemap = order.map((id) => {
    const layer = map.getLayer(id);
    return layer?.source && map.getSource(layer.source)?.type === "vector" ? layer.type : null;
  });
  const lastRoad = basemap.findLastIndex((type, index) =>
    (type === "line" || type === "fill" || type === "fill-extrusion") && !order[index]!.startsWith("boundary"));
  return order.find((_, index) => index > lastRoad && basemap[index] === "symbol");
}
