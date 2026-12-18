import { validateMapViewport, type MapViewportSnapshot } from "@/lib/mobileShell";

/**
 * The camera of one browser history entry of the map.
 *
 * It lives only in `history.state`, so it belongs to this tab and this entry:
 * Back, Forward and a reload of the entry find it, and a new visit or a shared
 * link never does. It is never written after a location request
 * (`mapLocationWasExposed`), so it cannot hold the reader's position.
 */
const MAP_HISTORY_CAMERA_KEY = "pubmaxMapCamera";

export function readMapHistoryCamera(state: unknown): MapViewportSnapshot | null {
  if (!state || typeof state !== "object") return null;
  const raw = (state as Record<string, unknown>)[MAP_HISTORY_CAMERA_KEY];
  const viewport = validateMapViewport(raw);
  if (!viewport) return null;
  return (raw as { openingPadding?: unknown }).openingPadding === true ? { ...viewport, openingPadding: true } : viewport;
}

export function withMapHistoryCamera(
  state: unknown,
  viewport: MapViewportSnapshot,
): Record<string, unknown> {
  const base = state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
  base[MAP_HISTORY_CAMERA_KEY] = {
    center: [viewport.center[0], viewport.center[1]],
    zoom: viewport.zoom,
    pitch: viewport.pitch,
    bearing: viewport.bearing,
    ...(viewport.openingPadding ? { openingPadding: true } : {}),
  };
  return base;
}

export function withoutMapHistoryCamera(state: unknown): unknown {
  if (!state || typeof state !== "object" || !(MAP_HISTORY_CAMERA_KEY in state)) return state;
  const base = { ...(state as Record<string, unknown>) };
  delete base[MAP_HISTORY_CAMERA_KEY];
  return base;
}
