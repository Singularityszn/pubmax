import { lazy, Suspense, useRef } from "react";
import { MapPin } from "lucide-react";

import { isRecordlessMapSelection } from "@/lib/pubMap";
import { useVisibleVenue, useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";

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

export function MapListPhoto({ venueId, name, imageUrl }: { venueId: string; name: string; imageUrl?: string | null }) {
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
