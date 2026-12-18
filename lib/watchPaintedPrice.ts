import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import { BASEMAP_DRAWN_EVENT, markPubmaxTiming, PINS_VISIBLE_EVENT, PRICED_PIN_PAINTED_EVENT } from "@/lib/performanceMarks";

type PriceProbeWindow = Window & { __pubmaxPaintedMapTapPoints?: { priced?: () => unknown[] } };

// Frames to keep checking after the cover is gone. The pin entrance can hold
// opacity at 0 for a few frames, and nothing else announces that it finished.
const FRAME_FOLLOW = 30;
const WAKE_EVENTS = [PINS_VISIBLE_EVENT, MAP_PIN_REVEAL_EVENT, BASEMAP_DRAWN_EVENT];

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

function canvasReady(): HTMLCanvasElement | null {
  const canvas = document.querySelector<HTMLCanvasElement>(".maplibregl-canvas");
  if (document.visibilityState !== "visible" || document.querySelector(".mapLoading") ||
      document.documentElement.dataset.mapPreview === "on" ||
      !canvas || !isVisible(canvas)) return null;
  return canvas;
}

function visiblePrice(): boolean {
  if (!canvasReady()) return false;
  return visiblePricedDonut() || Boolean((window as PriceProbeWindow).__pubmaxPaintedMapTapPoints?.priced?.().length);
}

/** Mark the first frame a priced pin is actually visible. Wake on the reveal, not a timer. */
export function watchPaintedPrice(timeoutMs: number, mountMs: number): () => void {
  let frame: number | undefined;
  let follow = 0;
  let stopped = false;
  const deadline = performance.now() + timeoutMs;
  const stop = () => {
    stopped = true;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    for (const name of WAKE_EVENTS) window.removeEventListener(name, schedule);
    observer?.disconnect();
  };
  const confirm = () => {
    frame = undefined;
    if (stopped || performance.now() > deadline) return;
    try {
      if (visiblePrice()) {
        stop();
        markPubmaxTiming(PRICED_PIN_PAINTED_EVENT);
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    followUp();
  };
  const check = () => {
    frame = undefined;
    if (stopped || performance.now() > deadline) return;
    try {
      if (visiblePrice()) {
        frame = window.requestAnimationFrame(confirm);
        return;
      }
    } catch { /* The map can be replaced between samples. */ }
    followUp();
  };
  function followUp() {
    if (follow <= 0 || !canvasReady()) return;
    follow -= 1;
    frame = window.requestAnimationFrame(check);
  }
  function schedule() {
    if (stopped) return;
    follow = FRAME_FOLLOW;
    if (frame !== undefined) return;
    frame = window.requestAnimationFrame(check);
  }
  const observer = typeof MutationObserver === "function"
    ? new MutationObserver(schedule)
    : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-map-preview"] });
  if (document.body) observer?.observe(document.body, { childList: true, subtree: true });
  for (const name of WAKE_EVENTS) window.addEventListener(name, schedule);
  if (performance.getEntriesByName(PINS_VISIBLE_EVENT).some((entry) => entry.startTime >= mountMs)) schedule();
  return stop;
}
