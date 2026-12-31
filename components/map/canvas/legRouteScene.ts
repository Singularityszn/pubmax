import type * as maplibregl from "maplibre-gl";

import type { LegOption, LegPart } from "@/lib/legOptions";
import { lineColour } from "@/lib/tfl";
import { drawnWalkPath } from "@/lib/walkRoute";

import { basemapLabelFloor } from "./directionsLine";
import type { SceneCtx } from "./buildScene";

// The way to the next stop the reader chose in Night Mode ("Ways to get
// there", lib/legRouteOnMap.ts), drawn on the map like a maps app draws
// directions: a ride in its own TfL line colour on a white edge, and a walk as
// a row of dots. A walk with no street path is not drawn, because a straight
// line would run through buildings. It sits with the crawl route, under the
// labels and pins, and it never moves the camera.

/** TfL's bus red, for a bus part (lib/tfl.ts LINE_COLOURS holds rail lines). */
const BUS_RED = "#DC241F";

/** The TfL line id for a line name: "Hammersmith & City" is "hammersmith-city". */
function lineIdFor(part: LegPart): string {
  if (part.mode === "elizabeth-line") return "elizabeth";
  if (part.mode === "dlr") return "dlr";
  if (part.mode === "tram") return "tram";
  return (part.line ?? "")
    .toLowerCase()
    .replace(/\s+line$/, "")
    .replace(/\s*&\s*/g, "-")
    .replace(/\s+/g, "-");
}

/** A part's colour: its TfL line colour, bus red, or null for a walk (the route colour). */
function legPartColour(part: LegPart): string | null {
  if (part.mode === "walking") return null;
  if (part.mode === "bus") return BUS_RED;
  return lineColour(lineIdFor(part));
}

/** One LineString per part of the chosen way, or nothing when none is chosen. */
export function legRouteToLines(option: LegOption | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const part of option?.parts ?? []) {
    const walk = part.mode === "walking";
    if (part.path.length < 2 || (walk && option!.estimate)) continue;
    const colour = legPartColour(part);
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: walk ? drawnWalkPath(part.path) : part.path },
      properties: {
        walk,
        colour: colour ?? "",
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export function buildLegRoute(ctx: SceneCtx) {
  const { map, tokens, dark, addLayerOnce } = ctx;
  const data = ctx.legRoute ?? legRouteToLines(null);
  if (!map.getSource("leg-route")) {
    map.addSource("leg-route", { type: "geojson", data });
  }
  const ride: maplibregl.FilterSpecification = ["==", ["get", "walk"], false];
  const walk: maplibregl.FilterSpecification = ["==", ["get", "walk"], true];
  const underLabels = basemapLabelFloor(map);
  // The white edge under a ride, as a maps app draws it.
  addLayerOnce({
    id: "leg-route-casing",
    type: "line",
    source: "leg-route",
    filter: ride,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": dark ? tokens.inkDeep : tokens.paper, "line-width": 10, "line-opacity": 0.95 },
  }, underLabels);
  addLayerOnce({
    id: "leg-route-ride",
    type: "line",
    source: "leg-route",
    filter: ride,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "colour"], "line-width": 6 },
  }, underLabels);
  // A walk TfL planned: a row of round dots along the street path, on the same
  // casing and edge as every other walk.
  addLayerOnce({
    id: "leg-route-walk-edge",
    type: "line",
    source: "leg-route",
    filter: walk,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": dark ? tokens.inkDeep : tokens.paper, "line-width": 11 },
  }, underLabels);
  addLayerOnce({
    id: "leg-route-walk",
    type: "line",
    source: "leg-route",
    filter: walk,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": tokens.routeLine, "line-width": 7, "line-dasharray": [0, 1.5] },
  }, underLabels);
}
