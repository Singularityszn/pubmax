import type { MapEntryType } from "@/lib/mapLoadTimingEvent";

export type MapEntryTiming = {
  startMs: number;
  type: MapEntryType;
  reported: boolean;
  hidden: boolean;
};

let path: string | undefined;
let entry: MapEntryTiming = { startMs: 0, type: "document", reported: false, hidden: false };
let firstMountMs: number | undefined;

/** Next calls this at navigation intent, before the destination downloads. */
export function startMapEntryTransition(url: string): void {
  const target = new URL(url, window.location.href).pathname;
  path ??= window.location.pathname;
  if (target === path) return;
  path = target;
  entry = { startMs: performance.now(), type: "route", reported: false, hidden: document.visibilityState === "hidden" };
}

export function mapEntryTiming(mountMs: number): { entry: MapEntryTiming; firstMountMs: number } {
  path ??= window.location.pathname;
  firstMountMs ??= mountMs;
  return { entry, firstMountMs };
}

export function observeMapEntryVisibility(): void {
  if (typeof document === "undefined") return;
  entry.hidden = document.visibilityState === "hidden";
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") entry.hidden = true;
  });
}
