"use client";

import { useEffect } from "react";

import { trackEvent } from "@/lib/analytics";

/** One listener keeps booking analytics out of every server-rendered card. */
export default function BookingClickAnalytics(): null {
  useEffect(() => {
    function onClick(event: MouseEvent): void {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[data-booking-link], a[data-pub-action]");
      if (!link) return;
      switch (link.dataset.pubAction) {
        case "map": return trackEvent("pub_map_clicked");
        case "menu": return trackEvent("pub_menu_clicked");
        case "directions": return trackEvent("pub_directions_clicked");
        case "plan": return trackEvent("pub_plan_clicked");
      }
      const venueId = link.dataset.venueId;
      const tier = link.dataset.tier;
      if (!venueId || !tier) return;
      trackEvent("booking_click", { venueId, tier });
    }

    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return null;
}
