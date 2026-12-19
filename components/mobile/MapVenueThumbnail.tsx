import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";

import { isRecordlessMapSelection } from "@/lib/pubMap";
import { warmVenueDetail } from "@/lib/warmVenueDetail";

import "./mapVenueThumbnail.css";

const MapVenueArtwork = lazy(() => import("./MapVenueArtwork").catch(() => ({
  default: () => <MapPin size={18} />,
})));

export default function MapVenueThumbnail({ name, venueId }: { name: string; venueId?: string }) {
  const slot = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<{ id: string; url: string }>();
  useEffect(() => {
    const node = slot.current;
    if (!node || !venueId || isRecordlessMapSelection(venueId) || typeof IntersectionObserver === "undefined") return;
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
  }, [venueId]);

  return (
    <span ref={slot} className="mapVenueThumbnail" aria-hidden="true">
      <Suspense fallback={<MapPin size={18} />}>
        <MapVenueArtwork name={name} imageUrl={photo && photo.id === venueId ? photo.url : undefined} />
      </Suspense>
    </span>
  );
}
