import { useEffect, useEffectEvent, useRef } from "react";

// The venue key only resets the local guard. It never goes to analytics.
export function useVisiblePriceEntry(venueId: string, enabled: boolean, onVisible: () => void) {
  const report = useEffectEvent(onVisible);
  const entry = useRef<HTMLDivElement>(null);
  const openedVenueId = useRef<string | null>(null);
  // The sheet can mount folded, under another tab or outside the viewport.
  // Keep its existing view count separate from the first visible entry step.
  useEffect(() => {
    const target = entry.current;
    if (!enabled || !target || openedVenueId.current === venueId
      || typeof IntersectionObserver === "undefined") return;
    const threshold = 0.01;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1);
      if (!active || document.hidden || !latest?.isIntersecting || latest.intersectionRatio < threshold) return;
      stop();
      openedVenueId.current = venueId;
      report();
    }, { threshold });
    function observeVisibleDocument() {
      observer.disconnect();
      if (!document.hidden && target) observer.observe(target);
    }
    function stop() {
      active = false;
      observer.disconnect();
      document.removeEventListener("visibilitychange", observeVisibleDocument);
    }
    document.addEventListener("visibilitychange", observeVisibleDocument);
    observeVisibleDocument();
    return stop;
  }, [enabled, venueId]);
  return entry;
}
