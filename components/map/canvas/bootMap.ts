import type * as maplibregl from "maplibre-gl";

import { sameCameraPose } from "@/lib/mapOpeningPreview";
import { PHONE_MAP_QUERY } from "@/lib/phoneOpeningFrame";

/** The map public/map-engine-boot.js built before the app's JavaScript arrived. */
type MapBoot = { host: HTMLElement; map: maplibregl.Map | null; loaded: boolean; picture: HTMLImageElement; controller: AbortController; hold?: () => boolean };
type BootWindow = Window & { __pubmaxMapBoot?: MapBoot };

const pictures = new WeakMap<maplibregl.Map, HTMLImageElement>();

/** The street picture an adopted map drew, already loaded. A new image of it can lose the race with the style on a slow link. */
export function bootPicture(map: maplibregl.Map): HTMLImageElement | undefined {
  return pictures.get(map);
}

/**
 * The document's map, taken over as the map these options would build, or
 * null when there is none to take. It keeps its engine, worker, GL context and
 * the frame on screen. Everything else is set as a new map has it: the
 * container, the bounds, the pixel ratio and the style, whose `style.load` and
 * `load` reach the caller's listeners as a new map's do. A map built for
 * another camera is dropped, and the caller builds its own.
 */
export function adoptBootMap(options: maplibregl.MapOptions): maplibregl.Map | null {
  const holder = window as BootWindow;
  const boot = holder.__pubmaxMapBoot;
  if (!boot) return null;
  delete holder.__pubmaxMapBoot;
  boot.controller.abort();
  const { host, map, loaded, picture } = boot;
  const container = options.container;
  const centre = map?.getCenter();
  const fits =
    map && centre && container instanceof HTMLElement && Array.isArray(options.center) &&
    !options.canvasContextAttributes && window.matchMedia(PHONE_MAP_QUERY).matches &&
    sameCameraPose(
      { center: [centre.lng, centre.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() },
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
  if (options.pixelRatio) map.setPixelRatio(options.pixelRatio);
  map.cancelPendingTileRequestsWhileZooming = options.cancelPendingTileRequestsWhileZooming ?? true;
  if (options.style) map.setStyle(options.style, { diff: false, transformStyle: options.transformStyle });
  // MapLibre says `load` once. A map that said it for the document's frame
  // says it again when the caller's style has drawn.
  if (loaded) map.once("idle", () => map.fire("load"));
  return map;
}
