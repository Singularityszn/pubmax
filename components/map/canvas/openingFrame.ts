import * as maplibregl from "maplibre-gl";
import { widenOpeningBounds } from "./mapBounds";
import { keepLastMapPicture, openUnderLastMapPicture } from "./lastMapPicture";
import { prepareOpeningStreets } from "./openingStreets";

import {
  MAP_OPENING_PREVIEW_DONE_MARK,
  MAP_OPENING_PREVIEW_RETRACT_EVENT,
  MAP_OPENING_PREVIEW_TURN_EVENT,
  openingTurnBearing,
  sameCameraPose,
  type OpeningCameraPose,
} from "@/lib/mapOpeningPreview";
import { opensOnCityCamera, PHONE_MAP_QUERY, PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";

import type { MapViewportSnapshot } from "@/lib/mobileShell";

type View = { center: readonly [number, number]; zoom: number; pitch?: number; openingPadding?: true };

/** The maps that still hold their opening frame's padding. */
const heldOpeningFrames = new WeakSet<maplibregl.Map>();

export function currentMapView(map: maplibregl.Map): MapViewportSnapshot {
  const { lng, lat } = map.getCenter();
  return {
    center: [lng, lat],
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    ...(heldOpeningFrames.has(map) ? { openingPadding: true as const } : {}),
  };
}

export function restorePhoneOpeningPadding(map: maplibregl.Map): void {
  map.setPadding({ ...PHONE_OPENING_PADDING });
  heldOpeningFrames.add(map);
}

function poseOf(map: maplibregl.Map): OpeningCameraPose {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
}

/** True when a move ends where the camera already is. A glide there draws the same map on every frame. */
export function holdsCamera(map: maplibregl.Map, move: maplibregl.EaseToOptions): boolean {
  if (!move.center || move.offset) return false;
  const now = poseOf(map);
  const { lng, lat } = maplibregl.LngLat.convert(move.center);
  return sameCameraPose(now, {
    center: [lng, lat], zoom: move.zoom ?? now.zoom, pitch: move.pitch ?? now.pitch, bearing: move.bearing ?? now.bearing,
  });
}

/**
 * The opening frame of a map just built. On a phone, a map built on its city's
 * camera is padded to the free map (lib/phoneOpeningFrame.ts) before its first
 * frame, and keeps that padding until the app first moves the camera for
 * anything but the opening (`releaseOpeningFrame`). A reader's gesture keeps
 * it, because a release redraws the ground and a finger would feel the map
 * shift.
 *
 * Then it watches the camera for the document's opening preview. A camera that
 * moves while the preview is up (an opening location, a resumed view) is a
 * frame the preview did not draw, and it must not hang in place while the
 * ground slides under it: it stands down on the first frame the camera has
 * MOVED. The arrival turn is the exception: it only turns, and the preview
 * turns with it. Not on `movestart`, which `resize()` also fires with the
 * camera where it was: the phone's first resize stood the preview down within
 * half a second of construction on every cold visit, seconds before the reveal
 * (measured, 390x844, 4x CPU). Once the preview has stood down this listens no
 * more.
 */
export function holdOpeningFrame(map: maplibregl.Map, view: View, cityView: View): void {
  const phone = window.matchMedia(PHONE_MAP_QUERY);
  if (phone.matches && (view.openingPadding || opensOnCityCamera(view, cityView))) {
    restorePhoneOpeningPadding(map);
  }
  openUnderLastMapPicture(map);
  const constructedPose = poseOf(map);
  prepareOpeningStreets(map, constructedPose);
  keepLastMapPicture(map, () => poseOf(map));
  // Padding moves the picture without moving the centre.
  const paddingOf = () => JSON.stringify(map.getPadding());
  const constructedPadding = paddingOf();
  const onOpeningMove = () => {
    if (performance.getEntriesByName(MAP_OPENING_PREVIEW_DONE_MARK).length > 0) {
      stopWatching();
      return;
    }
    const pose = poseOf(map);
    const samePadding = paddingOf() === constructedPadding;
    if (sameCameraPose(pose, constructedPose) && samePadding) return;
    // The arrival turn only turns the camera, and the preview turns with it
    // rather than leaving the loading paper on screen until the reveal.
    const turned = samePadding ? openingTurnBearing(pose, constructedPose) : null;
    if (turned !== null) {
      window.dispatchEvent(new CustomEvent<number>(MAP_OPENING_PREVIEW_TURN_EVENT, { detail: turned }));
      return;
    }
    standDown();
  };
  // Turning the phone flips the preview's CSS offset; the padding must follow,
  // and the preview no longer matches the map, so it stands down.
  const onBreakpoint = () => {
    standDown();
    releaseOpeningFrame(map);
  };
  const stopWatching = () => {
    map.off("move", onOpeningMove);
    map.off("remove", stopWatching);
    phone.removeEventListener?.("change", onBreakpoint);
  };
  const standDown = () => {
    stopWatching();
    if (performance.getEntriesByName(MAP_OPENING_PREVIEW_DONE_MARK).length > 0) return;
    window.dispatchEvent(new Event(MAP_OPENING_PREVIEW_RETRACT_EVENT));
  };
  map.on("move", onOpeningMove);
  // The browser keeps a media query that has a listener, and this one holds the map.
  map.on("remove", stopWatching);
  phone.addEventListener?.("change", onBreakpoint);
}

/**
 * Hands a padded opening camera back to the canvas middle, just before a move
 * the app makes (components/map/canvas/useMapCamera.ts), because every such
 * move aims at the canvas middle. The ground at the canvas middle becomes the
 * centre, at the zoom that draws it the same height, so the move starts from
 * nearly the frame on screen: padding tilts the view a few degrees, which no
 * unpadded camera at the same pitch can match exactly, and the rest is a few
 * pixels at the screen edges as the move begins.
 */
export function releaseOpeningFrame(map: maplibregl.Map): void {
  widenOpeningBounds(map);
  if (!heldOpeningFrames.delete(map)) return;
  const container = map.getContainer();
  const x = container.clientWidth / 2;
  const y = container.clientHeight / 2;
  const span = 40;
  const above = maplibregl.MercatorCoordinate.fromLngLat(map.unproject([x, y - span]));
  const below = maplibregl.MercatorCoordinate.fromLngLat(map.unproject([x, y + span]));
  const groundPx = Math.hypot(below.x - above.x, below.y - above.y) * 512 * 2 ** map.getZoom();
  // An unpadded camera draws a world pixel at its centre cos(pitch) pixels tall.
  const cosPitch = Math.cos((map.getPitch() * Math.PI) / 180);
  const zoom = map.getZoom() + Math.log2((2 * span) / (groundPx * cosPitch));
  map.jumpTo({
    center: map.unproject([x, y]),
    zoom: Number.isFinite(zoom) ? zoom : map.getZoom(),
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
  });
}
