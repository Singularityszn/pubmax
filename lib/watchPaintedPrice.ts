import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import {
  BASEMAP_DRAWN_EVENT,
  markPubmaxTiming,
  PINS_VISIBLE_EVENT,
  PRICED_PIN_PAINTED_EVENT,
} from "@/lib/performanceMarks";

type PriceProbeWindow = Window & { __pubmaxPaintedMapTapPoints?: { priced?: () => unknown[] } };
const SAMPLE_INTERVAL_MS = 500;

function isVisible(element: HTMLElement): boolean {
  if (typeof element.checkVisibility === "function") return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0) return false;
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

function visiblePrice(): boolean {
  const canvas = document.querySelector<HTMLCanvasElement>(".maplibregl-canvas");
  if (document.visibilityState !== "visible" || document.querySelector(".mapLoading") ||
      document.documentElement.dataset.mapPreview === "on" ||
      !canvas || !isVisible(canvas)) return false;
  return visiblePricedDonut() || Boolean((window as PriceProbeWindow).__pubmaxPaintedMapTapPoints?.priced?.().length);
}

/** Sample on map reveal/DOM transitions with a 500 ms fallback until this visit ends. */
export function watchPaintedPrice(timeoutMs: number, mountMs: number): () => void {
  let timer: number | undefined;
  let frame: number | undefined;
  let observer: MutationObserver | undefined;
  let stopped = false;
  let started = false;
  const deadline = performance.now() + timeoutMs;

  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    timer = undefined;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    observer?.disconnect();
    observer = undefined;
    window.removeEventListener(PINS_VISIBLE_EVENT, start);
    window.removeEventListener(MAP_PIN_REVEAL_EVENT, nudge);
    window.removeEventListener(BASEMAP_DRAWN_EVENT, nudge);
    document.removeEventListener("visibilitychange", nudge);
  };

  const scheduleFallback = () => {
    window.clearTimeout(timer);
    if (!stopped) timer = window.setTimeout(check, SAMPLE_INTERVAL_MS);
  };

  const check = () => {
    if (stopped || performance.now() > deadline) return;
    window.clearTimeout(timer);
    timer = undefined;
    if (frame !== undefined) return;
    try {
      if (visiblePrice()) {
        frame = window.requestAnimationFrame(() => {
          frame = undefined;
          try {
            if (!stopped && performance.now() <= deadline && visiblePrice()) {
              stop();
              markPubmaxTiming(PRICED_PIN_PAINTED_EVENT);
              return;
            }
          } catch { /* The map can be replaced between samples. */ }
          scheduleFallback();
        });
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    scheduleFallback();
  };

  function nudge() {
    if (!started || stopped || frame !== undefined) return;
    check();
  }

  function start() {
    if (started || stopped) return;
    started = true;
    window.removeEventListener(PINS_VISIBLE_EVENT, start);
    window.addEventListener(MAP_PIN_REVEAL_EVENT, nudge);
    window.addEventListener(BASEMAP_DRAWN_EVENT, nudge);
    document.addEventListener("visibilitychange", nudge);
    if (typeof MutationObserver === "function") {
      observer = new MutationObserver(nudge);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-map-preview", "data-early-map"],
      });
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
      }
    }
    check();
  }

  if (performance.getEntriesByName(PINS_VISIBLE_EVENT).some((entry) => entry.startTime >= mountMs)) start();
  else window.addEventListener(PINS_VISIBLE_EVENT, start, { once: true });
  return stop;
}
