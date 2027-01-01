import { useEffect, useRef } from "react";

const SETTLE_MS = 8_000;
/** Wider than this the share block sits beside the route, which cannot push it (planDetail.css). */
const STACKED = "(max-width: 900px)";
const TAKEOVERS = ["pointerdown", "wheel", "touchmove", "keydown", "hashchange"] as const;

/**
 * A save lands on #share. Where the two are stacked, the route loads above it and pushes it away,
 * so the page follows the block until the route has settled or the reader does anything.
 */
export function useShareLanding(ready: boolean): void {
  const over = useRef(false);

  useEffect(() => {
    if (window.location.hash !== "#share" || !window.matchMedia?.(STACKED).matches) {
      over.current = true;
      return;
    }
    const takeOver = () => { over.current = true; };
    for (const event of TAKEOVERS) window.addEventListener(event, takeOver, { passive: true });
    return () => { for (const event of TAKEOVERS) window.removeEventListener(event, takeOver); };
  }, []);

  useEffect(() => {
    if (!ready || over.current) return;
    document.getElementById("plan-share-title")?.focus({ preventScroll: true });
    const follow = () => {
      if (!over.current) document.getElementById("share")?.scrollIntoView?.({ block: "start", behavior: "instant" });
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(document.body);
    const settled = setTimeout(() => {
      over.current = true;
      observer.disconnect();
    }, SETTLE_MS);
    return () => { clearTimeout(settled); observer.disconnect(); };
  }, [ready]);
}
