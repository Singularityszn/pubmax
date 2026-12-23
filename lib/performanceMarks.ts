import { warmHeldFaces } from "@/lib/faceHold";

export type PubmaxPerformanceMark =
  | "pubmax:auth-provider-mounted"
  | "pubmax:auth-sdk-requested"
  | "pubmax:auth-sdk-imported"
  | "pubmax:auth-client-built"
  | "pubmax:auth-form-ready"
  | "pubmax:auth-bootstrap-settled"
  | "pubmax:drop-tap"
  | "pubmax:drop-route-ready"
  | "pubmax:map-chunk-ready"
  | "pubmax:slim-venues-ready"
  | "pubmax:composer-mounted"
  | "pubmax:composer-interactive"
  | "pubmax:first-pins"
  | "pubmax:map-constructed"
  | "pubmax:map-style-load"
  | "pubmax:map-first-frame"
  | "pubmax:map-no-frame"
  | "pubmax:map-icons-ready"
  | "pubmax:map-scene-built"
  | "pubmax:pubs-source-loaded"
  | "pubmax:pins-visible"
  | "pubmax:priced-pin-painted"
  | "pubmax:basemap-drawn"
  | "pubmax:pin-entrance-settled";

const FIRST_PINS_EVENT = "pubmax:first-pins";
/** Dispatched on window when the pin layers are first made visible. */
export const PINS_VISIBLE_EVENT = "pubmax:pins-visible";
export const PRICED_PIN_PAINTED_EVENT = "pubmax:priced-pin-painted";
/**
 * Dispatched on window, and marked, on the first frame the streets in view are
 * all drawn: a basemap tile has loaded and no tile in view is still loading.
 */
export const BASEMAP_DRAWN_EVENT = "pubmax:basemap-drawn";
export const FIRST_PINS_SEEN_KEY = "pubmax:first-pins-seen:v1";

declare global {
  interface Window {
    __pubmaxFirstPinsReady?: boolean;
  }
}

function readFirstPinsSeen(): boolean {
  try {
    return window.localStorage.getItem(FIRST_PINS_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

let seenBeforeThisPage: boolean | undefined;

/**
 * Whether the reader saw pins on an earlier page, so the map's own files are
 * likely cached. This page's first pins write the same key; the answer keeps
 * what the key held before they did.
 */
export function firstPinsSeenBeforeThisPage(): boolean {
  if (typeof window === "undefined") return false;
  return seenBeforeThisPage ?? readFirstPinsSeen();
}

export function markPubmaxTiming(name: PubmaxPerformanceMark): void {
  if (typeof performance !== "undefined" && typeof performance.mark === "function") {
    try {
      performance.mark(name);
    } catch {
      // Timing marks are diagnostic only; locked-down browsers should not break UI.
    }
  }
  if (typeof window === "undefined") return;
  if (name === PINS_VISIBLE_EVENT || name === BASEMAP_DRAWN_EVENT || name === PRICED_PIN_PAINTED_EVENT) {
    try {
      window.dispatchEvent(new Event(name));
    } catch {
      // The field-timing reporter listens for this; a restricted event API
      // must never affect the pins themselves.
    }
    if (name === PINS_VISIBLE_EVENT) warmHeldFaces();
    return;
  }
  if (name !== FIRST_PINS_EVENT) return;
  try {
    window.__pubmaxFirstPinsReady = true;
    seenBeforeThisPage ??= readFirstPinsSeen();
    try {
      window.localStorage.setItem(FIRST_PINS_SEEN_KEY, "1");
    } catch {
      // A blocked storage area must not affect the first-pins signal.
    }
    window.dispatchEvent(new Event(FIRST_PINS_EVENT));
  } catch {
    // The first-pins signal is an enhancement gate. A restricted event API
    // must never affect map rendering or its timing mark.
  }
}

// Where the browser has no idle callback (Safari), the panels wait this long so
// they do not share the frame that shows the pins.
const IDLE_FALLBACK_MS = 2000;

/**
 * Runs `run` once, at the first idle moment after the pin layers first show.
 * Code that no first pin needs loads here, so it never shares the network with
 * the pins. Returns a cancel.
 */
export function afterPinsVisible(run: () => void): () => void {
  return idleAfterMark(PINS_VISIBLE_EVENT, run);
}

/**
 * The same, after the real map has drawn. On a phone the pins first show on the
 * opening canvas, while the map still needs the network for its own first frame.
 */
export function afterBasemapDrawn(run: () => void): () => void {
  return idleAfterMark(BASEMAP_DRAWN_EVENT, run);
}

function idleAfterMark(event: typeof PINS_VISIBLE_EVENT | typeof BASEMAP_DRAWN_EVENT, run: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let idle: number | undefined;
  let timer: number | undefined;
  const schedule = () => {
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 2000 });
    else timer = window.setTimeout(run, IDLE_FALLBACK_MS);
  };
  const shown = typeof performance !== "undefined" && performance.getEntriesByName?.(event).length > 0;
  if (shown) schedule();
  else window.addEventListener(event, schedule, { once: true });
  return () => {
    window.removeEventListener(event, schedule);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    if (timer !== undefined) window.clearTimeout(timer);
  };
}
