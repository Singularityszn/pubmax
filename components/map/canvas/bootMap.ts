import type * as maplibregl from "maplibre-gl";

import { MAP_OPENING_PREVIEW_CAMERA, sameCameraPose } from "@/lib/mapOpeningPreview";
import { PHONE_MAP_QUERY } from "@/lib/phoneOpeningFrame";
import { mapPixelRatio } from "./webgl";

/** The map public/map-engine-boot.js built before the app's JavaScript arrived. */
type MapBoot = { host: HTMLElement; map: maplibregl.Map | null; loaded: boolean; picture: HTMLImageElement; controller: AbortController; renderer?: string; pubsDrawn?: Promise<void>; hold?: () => boolean };
type BootWindow = Window & { __pubmaxMapBoot?: MapBoot };

const pictures = new WeakMap<maplibregl.Map, HTMLImageElement>();

/** The street picture an adopted map drew, already loaded. A new image of it can lose the race with the style on a slow link. */
export function bootPicture(map: maplibregl.Map): HTMLImageElement | undefined {
  return pictures.get(map);
}

// Longer than the drawing takes on a slow phone. It only ends a wait for a draw that never comes.
const OPENING_PUBS_CEILING_MS = 1000;
// The painted-price watcher confirms a price over two frames (lib/watchPaintedPrice.ts).
const OPENING_PUBS_PAINT_FRAMES = 2;

/**
 * Runs `construct` once the document's map has shown its pubs. Taking the map
 * over replaces its style. When the app's files are already on the device, that
 * happened a moment before the pubs drew, and the pins then waited for the
 * app's whole scene. Without a drawing under way it runs at once. Returns a cancel.
 */
export function afterOpeningPubs(construct: () => void): () => void {
  const boot = (window as BootWindow).__pubmaxMapBoot;
  if (!boot?.map || !boot.pubsDrawn) {
    construct();
    return () => {};
  }
  let settled = false;
  const run = () => {
    if (settled) return;
    cancel();
    construct();
  };
  const ceiling = window.setTimeout(run, OPENING_PUBS_CEILING_MS);
  const cancel = () => {
    settled = true;
    window.clearTimeout(ceiling);
  };
  const paint = (frames: number) => {
    if (frames === 0) run();
    else window.requestAnimationFrame(() => paint(frames - 1));
  };
  void boot.pubsDrawn.then(() => paint(OPENING_PUBS_PAINT_FRAMES));
  return cancel;
}

// Check the view the app asked for. The reader can already have moved the phone map.
export function adoptBootMap(options: maplibregl.MapOptions): { map: maplibregl.Map; moved: boolean; renderer?: string } | null {
  const holder = window as BootWindow;
  const boot = holder.__pubmaxMapBoot;
  if (!boot) return null;
  delete holder.__pubmaxMapBoot;
  boot.controller.abort();
  const { host, map, loaded, picture } = boot;
  const container = options.container;
  const fits =
    map && container instanceof HTMLElement && Array.isArray(options.center) &&
    !options.canvasContextAttributes && window.matchMedia(PHONE_MAP_QUERY).matches &&
    sameCameraPose(
      MAP_OPENING_PREVIEW_CAMERA,
      {
        center: [options.center[0], options.center[1]],
        zoom: options.zoom ?? NaN,
        pitch: options.pitch ?? 0,
        bearing: options.bearing ?? 0,
      },
    );
  if (!fits) {
    if (map) map.remove();
    else host.remove();
    return null;
  }
  const { lng, lat } = map.getCenter();
  const moved = !sameCameraPose(MAP_OPENING_PREVIEW_CAMERA, {
    center: [lng, lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(),
  });
  const state = document.documentElement.dataset;
  if (state.mapPreview === "markers") state.mapPreview = "on";
  if (state.mapBoot) {
    state.mapBoot = "adopted";
    try {
      if (boot.hold?.()) state.mapBoot = "held";
    } catch { /* Keep the document buttons if the graphics context was lost. */ }
  }
  pictures.set(map, picture);
  host.className = host.className.replace("mapBoot", "").trim();
  host.style.cssText = "position:absolute;inset:0";
  container.append(host);
  map.resize();
  if (options.maxBounds) map.setMaxBounds(options.maxBounds);
  map.setPixelRatio(mapPixelRatio());
  map.cancelPendingTileRequestsWhileZooming = options.cancelPendingTileRequestsWhileZooming ?? true;
  if (options.transformRequest) map.setTransformRequest(options.transformRequest);
  if (options.style) map.setStyle(options.style, { diff: false, transformStyle: options.transformStyle });
  // MapLibre says `load` once. A map that said it for the document's frame
  // says it again when the caller's style has drawn.
  if (loaded) map.once("idle", () => map.fire("load"));
  return { map, moved, renderer: boot.renderer };
}
