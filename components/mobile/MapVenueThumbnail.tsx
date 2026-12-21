import { lazy, Suspense, useRef } from "react";
import { MapPin } from "lucide-react";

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
