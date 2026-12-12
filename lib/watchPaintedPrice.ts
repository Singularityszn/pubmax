import { markPubmaxTiming, PINS_VISIBLE_EVENT, PRICED_PIN_PAINTED_EVENT } from "@/lib/performanceMarks";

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

/** Sample the existing map probe at most twice a second, until this visit ends. */
export function watchPaintedPrice(timeoutMs: number, mountMs: number): () => void {
  let timer: number | undefined;
  let frame: number | undefined;
  let stopped = false;
  const deadline = performance.now() + timeoutMs;
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    window.removeEventListener(PINS_VISIBLE_EVENT, start);
  };
  const check = () => {
    if (stopped || performance.now() > deadline) return;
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
          if (!stopped) timer = window.setTimeout(check, SAMPLE_INTERVAL_MS);
        });
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    timer = window.setTimeout(check, SAMPLE_INTERVAL_MS);
  };
  function start() {
    window.removeEventListener(PINS_VISIBLE_EVENT, start);
    check();
  }
  if (performance.getEntriesByName(PINS_VISIBLE_EVENT).some((entry) => entry.startTime >= mountMs)) start();
  else window.addEventListener(PINS_VISIBLE_EVENT, start, { once: true });
  return stop;
}
