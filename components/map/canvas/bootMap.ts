import type * as maplibregl from "maplibre-gl";

import { MAP_OPENING_PREVIEW_CAMERA, sameCameraPose } from "@/lib/mapOpeningPreview";
import { PHONE_MAP_QUERY } from "@/lib/phoneOpeningFrame";
import { mapPixelRatio } from "./webgl";

/** The map public/map-engine-boot.js built before the app's JavaScript arrived. */
type MapBoot = { host: HTMLElement; wide: boolean; map: maplibregl.Map | null; loaded: boolean; picture: HTMLImageElement; controller: AbortController; renderer?: string; hold?: () => boolean; pubsPaint?: Promise<void> };
type BootWindow = Window & { __pubmaxMapBoot?: MapBoot };

const OPENING_PAINT_LIMIT_MS = 1000;
const pictures = new WeakMap<maplibregl.Map, HTMLImageElement>();

/** The street picture an adopted map drew, already loaded. A new image of it can lose the race with the style on a slow link. */
export function bootPicture(map: maplibregl.Map): HTMLImageElement | undefined {
  return pictures.get(map);
}

// Replacing the opening style cancels its worker. Give an in-flight local
// draw time to finish, but never wait on the network or a lost context.
export function afterOpeningPubs(construct: () => void): () => void {
  const boot = (window as BootWindow).__pubmaxMapBoot;
  if (!boot?.map || !boot.pubsPaint) {
    construct();
    return () => {};
  }
  let waiting = true;
  const cancel = () => {
    waiting = false;
    window.clearTimeout(timer);
  };
  const run = () => {
    if (!waiting) return;
    cancel();
    construct();
  };
  const timer = window.setTimeout(run, OPENING_PAINT_LIMIT_MS);
  void boot.pubsPaint.then(run);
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
    !options.canvasContextAttributes && window.matchMedia(PHONE_MAP_QUERY).matches !== boot.wide &&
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
