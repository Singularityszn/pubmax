import { lazy, Suspense, useRef, useState } from "react";
import { MapPin } from "lucide-react";

import { getWarmedVenue } from "@/lib/warmVenueDetail";
import { isRecordlessMapSelection } from "@/lib/pubMap";
import { useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";

import "./mapVenueThumbnail.css";

const MapVenueArtwork = lazy(() => import("./MapVenueArtwork").catch(() => ({
  default: () => <MapPin size={20} />,
})));

export default function MapVenueThumbnail({ name, venueId }: { name: string; venueId?: string }) {
  const slot = useRef<HTMLSpanElement>(null);
  const imageUrl = useVisibleVenuePhoto(slot, venueId && !isRecordlessMapSelection(venueId) ? venueId : undefined);
  return (
    <span ref={slot} className="mapVenueThumbnail" aria-hidden="true">
      <Suspense fallback={<MapPin size={20} />}>
        <MapVenueArtwork name={name} imageUrl={imageUrl} />
      </Suspense>
    </span>
  );
}

// Snapshot the photo when this pub enters the list. A late detail must not move the name under a finger.
export function MapListPhoto({ venueId, name, imageUrl }: { venueId: string; name: string; imageUrl?: string | null }) {
  const [photo] = useState(() => {
    if (imageUrl) return imageUrl;
    const cached = getWarmedVenue(venueId);
    return cached?.id === venueId ? cached.imageUrl : null;
  });
  return photo ? (
    <span className="mapVenueThumbnail" aria-hidden="true">
      <Suspense fallback={null}>
        <MapVenueArtwork name={name} imageUrl={photo} photoOnly />
      </Suspense>
    </span>
  ) : null;
}
