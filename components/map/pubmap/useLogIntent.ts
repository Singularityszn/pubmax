import { useEffect, useRef } from "react";

import { resolveMapLogIntent, shouldRunMapLogIntent } from "@/lib/mapLogIntent";
import { markPubmaxTiming } from "@/lib/performanceMarks";

// Both price intents share the venue picker and the Pint Drop composer.
export function useLogIntent(deps: {
  hasLogIntent: boolean;
  hasCategoryPriceIntent: boolean;
  loaded: boolean;
  firstFilteredVenueId: string;
  firstRouteId: string;
  selectedVenueId: string;
  selectedVenueResolvable: boolean;
  selectedVenueIsPub: boolean;
  selectVenue: (id: string) => void;
  openComposerForLog: () => void;
  setFallbackVisible: (visible: boolean) => void;
}) {
  const {
    hasLogIntent,
    hasCategoryPriceIntent,
    loaded,
    firstFilteredVenueId,
    firstRouteId,
    selectedVenueId,
    selectedVenueResolvable,
    selectedVenueIsPub,
    selectVenue,
    openComposerForLog,
    setFallbackVisible,
  } = deps;
  const handled = useRef<"pending" | "fallback" | "open">("pending");

  useEffect(() => {
    if (!hasLogIntent && !hasCategoryPriceIntent) {
      handled.current = "pending";
      setFallbackVisible(false);
      return;
    }
    if (handled.current === "open" && !selectedVenueId) handled.current = "pending";
    if (!shouldRunMapLogIntent({ hasLogIntent: hasLogIntent || hasCategoryPriceIntent, handled: handled.current === "open" })) return;
    if (!loaded && !selectedVenueId) {
      if (handled.current !== "fallback") setFallbackVisible(true);
      handled.current = "fallback";
      return;
    }
    const resolution = resolveMapLogIntent({
      hasLogIntent: hasLogIntent || hasCategoryPriceIntent,
      loaded,
      selectedVenueId,
      selectedVenueResolvable,
      selectedVenueIsPub,
      firstRouteId,
      firstFilteredVenueId,
    });
    if (resolution.status === "inactive" || resolution.status === "pending") return;
    if (resolution.status === "fallback") {
      if (handled.current !== "fallback") setFallbackVisible(true);
      handled.current = "fallback";
      return;
    }
    setFallbackVisible(false);
    markPubmaxTiming("pubmax:drop-route-ready");
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      handled.current = "open";
      selectVenue(resolution.venueId);
      openComposerForLog();
    });
    return () => {
      active = false;
    };
  }, [
    hasLogIntent,
    hasCategoryPriceIntent,
    loaded,
    firstFilteredVenueId,
    firstRouteId,
    openComposerForLog,
    selectVenue,
    selectedVenueId,
    selectedVenueIsPub,
    selectedVenueResolvable,
    setFallbackVisible,
  ]);
}
