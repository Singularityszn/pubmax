"use client";

import { useEffect } from "react";

import { trackEvent } from "@/lib/analytics";
import { setHydratedPubTracking } from "@/lib/pubLinkAnalytics";
import { countVenueSignal } from "@/lib/venueCounts";

/**
 * One listener keeps booking analytics out of every server-rendered card.
 * `venueId` names the pub a whole page is about. A list names it on each link.
 */
export default function BookingClickAnalytics({ venueId: pageVenueId }: { venueId?: string }): null {
  useEffect(() => {
    countVenueSignal(pageVenueId, "opened");
    setHydratedPubTracking((name) => trackEvent(name));
    function onClick(event: MouseEvent): void {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[data-booking-link], a[data-pub-action]");
      if (!link) return;
      const action = link.dataset.pubAction;
      const signal = action === "directions" || action === "menu" ? action : action ? null : "booking";
      if (signal) countVenueSignal(link.dataset.venueId ?? pageVenueId, signal);
      switch (link.dataset.pubAction) {
        case "directions": return trackEvent("pub_directions_clicked");
        case "plan": return trackEvent("pub_plan_clicked");
      }
      if (link.dataset.pubAction) return;
      const venueId = link.dataset.venueId;
      const tier = link.dataset.tier;
      if (!venueId || !tier) return;
      trackEvent("booking_click", { venueId, tier });
    }

    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [pageVenueId]);

  return null;
}
