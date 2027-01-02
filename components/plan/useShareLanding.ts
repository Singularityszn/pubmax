import { useEffect, useRef, useSyncExternalStore } from "react";

const SETTLE_MS = 8_000;
const TAKEOVERS = ["pointerdown", "wheel", "touchmove", "keydown", "hashchange"] as const;

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}

/**
 * A save lands on #share. Where the two are stacked, the route loads above it and pushes it away,
 * so the page follows the block until the route has settled or the reader does anything.
 */
export function useShareLanding(ready: boolean): boolean {
  // Next pushes the address without a fragment navigation, so :target can stay unset.
  const landing = useSyncExternalStore(subscribe, () => window.location.hash === "#share", () => false);
  const over = useRef(false);

  useEffect(() => {
    over.current = !landing;
    if (!landing) return;
    const takeOver = () => { over.current = true; };
    for (const event of TAKEOVERS) window.addEventListener(event, takeOver, { passive: true });
    return () => { for (const event of TAKEOVERS) window.removeEventListener(event, takeOver); };
  }, [landing]);

  useEffect(() => {
    if (!ready || over.current) return;
    (document.querySelector<HTMLElement>(".savedPlanHeading strong") ?? document.getElementById("plan-share-title"))?.focus({ preventScroll: true });
    const follow = () => {
      if (!over.current) document.getElementById("share")?.scrollIntoView?.({ block: "start", behavior: "instant" });
    };
    follow();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(follow);
    observer.observe(document.body);
    const settled = setTimeout(() => {
      over.current = true;
      observer.disconnect();
    }, SETTLE_MS);
    return () => { clearTimeout(settled); observer.disconnect(); };
  }, [ready, landing]);
  return landing;
}
