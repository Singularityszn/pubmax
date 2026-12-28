import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

// The parts of MapLibre this app never asks for. Each source file here is
// compiled as the stub beside it, so the browser does not download it.
// Every map here is flat (no globe or terrain), reads vector tiles and pictures,
// and stops at MapLibre's default pitch of 60 degrees. Fog starts at 60 and the
// horizon is above that, so neither the fog nor the sky is ever drawn.
const missing = (name) => `throw new Error("The trimmed MapLibre build has no ${name}: scripts/lib/maplibreUnusedModules.mjs")`;
const absentClass = (name) => `export class ${name} { constructor() { ${missing(name)}; } }`;
// MapLibre builds one of each of these when its module loads.
const idleClass = (name) => `export class ${name} {}`;
const absentFunction = (name) => `export function ${name}() { ${missing(name)}; }`;
const noop = (name) => `export function ${name}() {}`;
const absentLayer = (type) => `${absentClass(`${type}StyleLayer`)} export const is${type}StyleLayer = () => false;`;

const EMPTY_SHADERS = [
  "_projection_globe.fragment", "_projection_globe.vertex",
  "atmosphere.fragment", "atmosphere.vertex",
  "collision_box.fragment", "collision_box.vertex",
  "collision_circle.fragment", "collision_circle.vertex",
  "color_relief.fragment", "color_relief.vertex",
  "debug.fragment", "debug.vertex",
  "fog.fragment", "fog.vertex",
  "heatmap.fragment", "heatmap.vertex",
  "heatmap_texture.fragment", "heatmap_texture.vertex",
  "hillshade.fragment", "hillshade.vertex",
  "hillshade_prepare.fragment", "hillshade_prepare.vertex",
  "line_gradient.fragment", "line_gradient.vertex",
  "line_gradient_sdf.fragment", "line_gradient_sdf.vertex",
  "sky.fragment", "sky.vertex",
  "terrain.fragment", "terrain.vertex",
  "terrain_depth.fragment", "terrain_depth.vertex",
  "terrain_height.fragment", "terrain_height.vertex",
];

/** Source file under maplibre-gl/src, and the module compiled in its place. */
const STUBS = {
  "geo/projection/globe_projection.ts": absentClass("GlobeProjection"),
  "geo/projection/vertical_perspective_projection.ts": absentClass("VerticalPerspectiveProjection"),
  "geo/projection/globe_covering_tiles_details_provider.ts": absentClass("GlobeCoveringTilesDetailsProvider"),
  "camera/globe_camera_math.ts": idleClass("GlobeCameraMath"),
  "camera/vertical_perspective_camera_motions.ts": idleClass("VerticalPerspectiveCameraMotions"),
  "camera/vertical_perspective_camera_solver.ts": idleClass("VerticalPerspectiveCameraSolver"),
  "camera/vertical_perspective_camera_math.ts": [
    idleClass("VerticalPerspectiveCameraMath"),
    absentFunction("createVerticalPerspectiveProjectedCamera"),
    absentFunction("projectVerticalPerspectiveTileCoordinates"),
    absentFunction("getTileRelativeCameraPosition"),
  ].join("\n"),
  // Terrain and elevation tiles.
  "render/terrain.ts": absentClass("Terrain"),
  "webgl/render_to_texture.ts": absentClass("RenderToTexture"),
  "webgl/draw/draw_terrain.ts": absentFunction("drawDepth") + absentFunction("drawTerrainHeightMap"),
  "source/raster_dem_tile_source.ts": absentClass("RasterDEMTileSource"),
  "source/raster_dem_tile_worker_source.ts": absentClass("RasterDEMTileWorkerSource"),
  // Layer types no style here uses.
  "style/style_layer/heatmap_style_layer.ts": absentLayer("Heatmap"),
  "style/style_layer/hillshade_style_layer.ts": absentLayer("Hillshade"),
  "style/style_layer/color_relief_style_layer.ts": absentLayer("ColorRelief"),
  "webgl/draw/draw_heatmap.ts": absentFunction("drawHeatmap"),
  "webgl/draw/draw_hillshade.ts": absentFunction("drawHillshade"),
  "webgl/draw/draw_color_relief.ts": absentFunction("drawColorRelief"),
  // Sky and fog, which this pitch never shows.
  "webgl/draw/draw_sky.ts": noop("drawSky") + noop("drawAtmosphere"),
  "webgl/draw/draw_fog.ts": [
    noop("drawFog"),
    "export const getGroundFogOpacity = () => 0;",
    "export const getLastDrapedLayerIndex = () => -1;",
  ].join("\n"),
  // Sources, the URL hash and the debug overlays.
  "source/video_source.ts": absentClass("VideoSource"),
  "source/canvas_source.ts": absentClass("CanvasSource"),
  // MapLibre Tile (MLT) decoder: every vector tile here is MVT (.pbf).
  "source/vector_tile_mlt.ts": absentClass("MLTVectorTile"),
  // Runtime style validator: style correctness is checked in unit tests.
  "style/validate_style.ts": [
    "const ok = () => [];",
    "export const validateStyle = Object.assign(ok, {",
    "  source: ok, sprite: ok, glyphs: ok, layer: ok, light: ok,",
    "  sky: ok, terrain: ok, filter: ok, paintProperty: ok, layoutProperty: ok,",
    "});",
    "export const SPEC_SOURCE_TYPES = new Set();",
    "export function validateStyleAndEmit() { return false; }",
    "export function emitValidationErrors() { return false; }",
    "export function validateAndEmit() { return false; }",
  ].join("\n"),
  "ui/hash.ts": absentClass("Hash"),
  "webgl/draw/draw_debug.ts": noop("drawDebug") + noop("drawDebugPadding") + noop("selectDebugSource"),
  "webgl/draw/draw_collision_debug.ts": noop("drawCollisionDebug"),
  ...Object.fromEntries(EMPTY_SHADERS.map((name) => [`shaders/glsl/${name}.glsl.g.ts`, 'export default "";'])),
};

// The two places where MapLibre takes a received style: a new one and a diff.
const STYLE_LOADER = "style/style.ts";
const RECEIVED_STYLES = [
  "options.transformStyle ? options.transformStyle(previousStyle, json) : json",
  "options.transformStyle ? options.transformStyle(serializedStyle, nextState) : nextState",
];

function filterReceivedStyles(code) {
  const filter = fileURLToPath(new URL("./maplibreDrawableStyle.mjs", import.meta.url));
  return RECEIVED_STYLES.reduce((result, received) => {
    if (result.split(received).length !== 2) throw new Error(`MapLibre's ${STYLE_LOADER} no longer has "${received}"`);
    return result.replace(received, `drawableStyle(${received})`);
  }, `import { drawableStyle } from ${JSON.stringify(filter)};\n${code}`);
}

/** A Rolldown plugin that compiles the stubs in place of the files above. */
export function trimMapLibre(root) {
  const source = join(root, "src") + sep;
  const unseen = new Set([STYLE_LOADER, ...Object.keys(STUBS)]);
  return {
    name: "trim-maplibre",
    load(id) {
      if (!id.startsWith(source)) return null;
      const file = id.slice(source.length).split(sep).join("/");
      if (!unseen.delete(file) && !Object.hasOwn(STUBS, file)) return null;
      if (file === STYLE_LOADER) return { code: filterReceivedStyles(readFileSync(id, "utf8")), moduleType: "ts" };
      return { code: STUBS[file], moduleType: "js" };
    },
    // A MapLibre upgrade that moves a file must not quietly ship it again.
    buildEnd(error) {
      if (!error && unseen.size) throw new Error(`MapLibre no longer has ${[...unseen].join(", ")}`);
    },
  };
}
