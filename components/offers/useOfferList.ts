"use client";

import { useCallback, useRef } from "react";
import { trackOffer } from "@/lib/offerAnalytics";

import type { OfferType } from "@/lib/offerSignals";

// Count a visible, populated list once, even if a filter or clock tick replaces its cards.
export function useOfferList(type: OfferType, populated: boolean) {
  const reported = useRef(false);
  return useCallback((list: HTMLUListElement | null) => {
    if (process.env.NEXT_PUBLIC_OFFER_ANALYTICS !== "1" || !list || !populated ||
        reported.current || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || reported.current || !entries.some((entry) => entry.isIntersecting)) return;
      reported.current = true;
      observer.disconnect();
      trackOffer(type, "visible");
    });
    observer.observe(list);
    return () => { active = false; observer.disconnect(); };
  }, [type, populated]);
}
