import { useEffect, useRef } from "react";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { resolveMapLogIntent, shouldRunMapLogIntent } from "@/lib/mapLogIntent";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { hasNonBeerPriceLens, withPriceContributionIntent } from "@/lib/priceContributionIntent";

// Price intents share the venue picker before opening the appropriate form.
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
  basePubOpen?: boolean;
  expandBasePrice?: () => void;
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
    basePubOpen,
    expandBasePrice,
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
    // National pubs resolve separately from the city list. Their own sheet
    // has a price editor, so never route this request to a different pub.
    if (hasCategoryPriceIntent && isNationalBaseVenueId(selectedVenueId)) {
      setFallbackVisible(false);
      if (basePubOpen && expandBasePrice) {
        handled.current = "open";
        expandBasePrice();
      }
      return;
    }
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
    if (hasNonBeerPriceLens(window.location.href)) {
      handled.current = "open";
      if (!hasCategoryPriceIntent) {
        const url = new URL(withPriceContributionIntent(window.location.href), window.location.origin);
        url.searchParams.delete("log");
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
        selectVenue(resolution.venueId);
      }
      return;
    }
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
    basePubOpen,
    expandBasePrice,
    selectVenue,
    selectedVenueId,
    selectedVenueIsPub,
    selectedVenueResolvable,
    setFallbackVisible,
  ]);
}
