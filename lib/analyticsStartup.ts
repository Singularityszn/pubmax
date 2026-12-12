import { MAP_PIN_READY_CEILING_MS, MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

let requested = false;
let ready = false;
const listeners = new Set<() => void>();

export function analyticsStartupReady(): boolean {
  return ready;
}

function requestStartup(): void {
  if (requested || typeof window === "undefined" || typeof document === "undefined") return;
  requested = true;
  let mapReady = false;
  const onMap = /^\/map(?:\/|$)/.test(window.location.pathname);
  const complete = () => {
    if (ready || document.visibilityState === "hidden") return;
    ready = true;
    document.removeEventListener("visibilitychange", onVisibility);
    performance.mark?.("pubmax:analytics-ready");
    for (const listener of [...listeners]) listener();
  };
  const idle = () => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(complete);
    else window.setTimeout(complete, 0);
  };
  const afterPinFrame = () => {
    mapReady = true;
    window.clearTimeout(ceiling);
    window.removeEventListener(MAP_PIN_REVEAL_EVENT, afterPinFrame);
    window.requestAnimationFrame(() => window.requestAnimationFrame(complete));
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") return;
    if (onMap && mapReady) afterPinFrame();
    else if (!onMap && document.readyState === "complete") idle();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const ceiling = onMap ? window.setTimeout(afterPinFrame, MAP_PIN_READY_CEILING_MS) : undefined;
  if (onMap) {
    window.addEventListener(MAP_PIN_REVEAL_EVENT, afterPinFrame);
    if (performance.getEntriesByName?.("pubmax:pins-visible").length) afterPinFrame();
  } else if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
}

export function subscribeAnalyticsStartup(listener: () => void): () => void {
  listeners.add(listener);
  requestStartup();
  return () => { listeners.delete(listener); };
}

export function afterAnalyticsStartup(callback: () => void): () => void {
  if (ready) {
    callback();
    return () => {};
  }
  const unsubscribe = subscribeAnalyticsStartup(() => {
    unsubscribe();
    callback();
  });
  return unsubscribe;
}
