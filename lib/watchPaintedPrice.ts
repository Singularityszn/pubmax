import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import { BASEMAP_DRAWN_EVENT, markPubmaxTiming, PINS_VISIBLE_EVENT, PRICED_PIN_PAINTED_EVENT } from "@/lib/performanceMarks";

type PriceProbeWindow = Window & { __pubmaxPaintedMapTapPoints?: { priced?: () => unknown[] } };
// The canvas places and fades pins without a DOM change, so a wake keeps
// checking for this many frames. The slow sample only catches what no wake saw.
const FRAME_FOLLOW = 30;
// Each frame check can query every rendered pin. A map with no priced pin wakes
// on every gesture, so frame checks stop after this many; the sample remains.
const FRAME_BUDGET = 120;
const SAMPLE_INTERVAL_MS = 500;
const WAKE_EVENTS = [MAP_PIN_REVEAL_EVENT, BASEMAP_DRAWN_EVENT];

function isVisible(element: HTMLElement): boolean {
  // The picture of the last map covers a live map that already answers taps, so that map counts as painted.
  const checkOpacity = document.documentElement.dataset.mapPreview !== "last";
  if (typeof element.checkVisibility === "function") return element.checkVisibility({ checkOpacity, checkVisibilityCSS: true });
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === "none" || style.visibility !== "visible" || (checkOpacity && style.opacity === "0")) return false;
  }
  return true;
}

function visiblePricedDonut(): boolean {
  return [...document.querySelectorAll<HTMLElement>('.donut-cluster-marker[aria-label*="£"]')].some((marker) => {
    if (!isVisible(marker)) return false;
    const rect = marker.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const top = document.elementFromPoint(x, y);
    return Boolean(top && (marker === top || marker.contains(top)));
  });
}

function canvasReady(): boolean {
  const canvas = document.querySelector<HTMLCanvasElement>(".maplibregl-canvas");
  const cover = document.querySelector<HTMLElement>(".mapLoading");
  return document.visibilityState === "visible" && !(cover && isVisible(cover)) &&
    document.documentElement.dataset.mapPreview !== "on" && Boolean(canvas && isVisible(canvas));
}

function visiblePrice(): boolean {
  if (!canvasReady()) return false;
  return visiblePricedDonut() || Boolean((window as PriceProbeWindow).__pubmaxPaintedMapTapPoints?.priced?.().length);
}

/**
 * Mark the first frame a priced pin stays visible for two frames. After the
 * pins show, map events and DOM changes wake a short run of frame checks.
 */
export function watchPaintedPrice(timeoutMs: number, mountMs: number): () => void {
  let frame: number | undefined;
  let timer: number | undefined;
  let follow = 0;
  let frameBudget = FRAME_BUDGET;
  let stopped = false;
  let observer: MutationObserver | undefined;
  const expiry = window.setTimeout(() => stop(), timeoutMs);
  const stop = () => {
    stopped = true;
    window.clearTimeout(expiry);
    window.clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    window.removeEventListener(PINS_VISIBLE_EVENT, arm);
    for (const name of WAKE_EVENTS) window.removeEventListener(name, wake);
    document.removeEventListener("visibilitychange", wake);
    observer?.disconnect();
  };
  const next = () => {
    if (follow > 0 && frameBudget > 0 && canvasReady()) {
      follow -= 1;
      frameBudget -= 1;
      frame = window.requestAnimationFrame(check);
    } else {
      timer = window.setTimeout(check, SAMPLE_INTERVAL_MS);
    }
  };
  const confirm = () => {
    frame = undefined;
    if (stopped) return;
    try {
      if (visiblePrice()) {
        stop();
        markPubmaxTiming(PRICED_PIN_PAINTED_EVENT);
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    next();
  };
  function check() {
    frame = undefined;
    timer = undefined;
    if (stopped) return;
    try {
      if (visiblePrice()) {
        frame = window.requestAnimationFrame(confirm);
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    next();
  }
  function wake() {
    if (stopped) return;
    follow = FRAME_FOLLOW;
    if (frame !== undefined || frameBudget <= 0) return;
    frameBudget -= 1;
    window.clearTimeout(timer);
    timer = undefined;
    frame = window.requestAnimationFrame(check);
  }
  function arm() {
    window.removeEventListener(PINS_VISIBLE_EVENT, arm);
    if (stopped) return;
    for (const name of WAKE_EVENTS) window.addEventListener(name, wake);
    document.addEventListener("visibilitychange", wake);
    if (typeof MutationObserver === "function") {
      observer = new MutationObserver(wake);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-map-preview"] });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    wake();
  }
  if (performance.getEntriesByName(PINS_VISIBLE_EVENT).some((entry) => entry.startTime >= mountMs)) arm();
  else window.addEventListener(PINS_VISIBLE_EVENT, arm, { once: true });
  return stop;
}
