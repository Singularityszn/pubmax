// Compiled into MapLibre's style loader by maplibreUnusedModules.mjs, so every
// style a map receives passes here before MapLibre reads it. OpenFreeMap can
// change its style at any time. A part this build cannot draw is left out, and
// the rest of the map still draws.
const LAYERS = ["background", "fill", "line", "symbol", "circle", "fill-extrusion", "raster"];
const SOURCES = ["vector", "raster", "geojson", "image"];
const hasStreets = (layers, sources) => layers.some((layer) => sources[layer?.source]?.type === "vector");

/** @param {import("maplibre-gl").StyleSpecification} style */
export function drawableStyle(style) {
  if (!style?.sources || !Array.isArray(style.layers)) return style;
  const { projection: _projection, sky: _sky, terrain: _terrain, ...rest } = style;
  const sources = Object.fromEntries(Object.entries(style.sources).filter(([, source]) =>
    SOURCES.includes(source?.type) && source.encoding !== "mlt"));
  const layers = style.layers.filter((layer) =>
    LAYERS.includes(layer?.type) &&
    (layer.type === "background" || Object.hasOwn(sources, layer.source)) &&
    !layer.paint?.["line-gradient"]);
  // A map with no streets left is an error, so the app loads its fallback style.
  if (hasStreets(style.layers, style.sources) && !hasStreets(layers, sources)) {
    throw new Error("This map build cannot draw the style's vector tiles");
  }
  return { ...rest, sources, layers };
}
