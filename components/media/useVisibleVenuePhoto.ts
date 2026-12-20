import { useEffect, useState, type RefObject } from "react";

import { warmVenueDetail } from "@/lib/warmVenueDetail";

export function useVisibleVenuePhoto(slot: RefObject<HTMLElement | null>, venueId?: string): string | undefined {
  const [photo, setPhoto] = useState<{ id: string; url: string }>();
  useEffect(() => {
    const node = slot.current;
    if (!node || !venueId || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || !active) return;
      observer.disconnect();
      void warmVenueDetail(venueId).then((detail) => {
        if (active && detail.status === "found" && detail.venue.imageUrl) {
          setPhoto({ id: venueId, url: detail.venue.imageUrl });
        }
      });
    });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [slot, venueId]);

  return photo && photo.id === venueId ? photo.url : undefined;
}
