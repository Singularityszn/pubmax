import { lazy, Suspense, useRef } from "react";

import { useVisibleVenue } from "@/components/media/useVisibleVenuePhoto";
import { isRecordlessMapSelection } from "@/lib/pubMap";

import "./mapVenueThumbnail.css";

const MapVenueArtwork = lazy(() => import("./MapVenueArtwork").catch(() => ({ default: () => null })));

export default function MapListPhoto({ venueId, name, imageUrl }: { venueId: string; name: string; imageUrl?: string | null }) {
  const slot = useRef<HTMLSpanElement>(null);
  const detail = useVisibleVenue(slot, imageUrl || isRecordlessMapSelection(venueId) ? undefined : venueId);
  const photo = imageUrl || (detail?.id === venueId ? detail.imageUrl : null);
  return (
    <span ref={slot} className="mapVenueThumbnail" aria-hidden="true">
      {photo ? <Suspense fallback={null}>
        <MapVenueArtwork name={name} imageUrl={photo} photoOnly />
      </Suspense> : null}
    </span>
  );
}
