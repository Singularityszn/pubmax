"use client";

import { useCallback, useRef, type RefCallback } from "react";
import { analyticsCollectionAllowed, subscribeAnalyticsConsent, trackEvent } from "@/lib/analytics";
import type { StreetRoundAction } from "@/lib/analyticsEvents";

export function trackStreetRoundAction(roundAction: Exclude<StreetRoundAction, "visible">) {
  trackEvent("street_round_interaction", { roundAction });
}

export function useStreetRoundAnalytics(): RefCallback<HTMLElement> {
  const seen = useRef(false);
  return useCallback((section: HTMLElement | null) => {
    if (!section || seen.current || typeof IntersectionObserver === "undefined") return;
    let observer: IntersectionObserver | null = null;
    const threshold = 0.01;
    const observe = () => {
      observer?.disconnect();
      observer = null;
      if (document.hidden || !analyticsCollectionAllowed()) return;
      observer = new IntersectionObserver((entries, source) => {
        const latest = entries.at(-1);
        if (observer !== source || document.hidden || !latest?.isIntersecting || latest.intersectionRatio < threshold) return;
        seen.current = true;
        stop();
        trackEvent("street_round_interaction", { roundAction: "visible" });
      }, { threshold });
      observer.observe(section);
    };
    const unsubscribe = subscribeAnalyticsConsent(observe);
    function stop() {
      unsubscribe();
      document.removeEventListener("visibilitychange", observe);
      observer?.disconnect();
      observer = null;
    }
    document.addEventListener("visibilitychange", observe);
    observe();
    return stop;
  }, []);
}
