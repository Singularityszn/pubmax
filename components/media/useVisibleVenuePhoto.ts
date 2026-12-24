import { useEffect, useState, type RefObject } from "react";

import type { Venue } from "@/lib/venues";
import { warmVenueDetail } from "@/lib/warmVenueDetail";

/** The pub's detail, read once `slot` is on screen. */
export function useVisibleVenue(slot: RefObject<HTMLElement | null>, venueId?: string): Venue | undefined {
  const [held, setHeld] = useState<{ id: string; venue: Venue }>();
  useEffect(() => {
    const node = slot.current;
    if (!node || !venueId || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || !active) return;
      observer.disconnect();
      void warmVenueDetail(venueId).then((detail) => {
        if (active && detail.status === "found") setHeld({ id: venueId, venue: detail.venue });
      });
    });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [slot, venueId]);

  return held && held.id === venueId ? held.venue : undefined;
}

export function useVisibleVenuePhoto(slot: RefObject<HTMLElement | null>, venueId?: string): string | undefined {
  return useVisibleVenue(slot, venueId)?.imageUrl || undefined;
}
