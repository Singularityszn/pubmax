import { lazy, Suspense, useRef } from "react";
import { MapPin } from "lucide-react";

import { isRecordlessMapSelection } from "@/lib/pubMap";
import { useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";

import "./mapVenueThumbnail.css";

const MapVenueArtwork = lazy(() => import("./MapVenueArtwork").catch(() => ({
  default: () => <MapPin size={20} />,
})));

export default function MapVenueThumbnail({ name, venueId, picture }: { name: string; venueId?: string; picture?: string }) {
  const slot = useRef<HTMLSpanElement>(null);
  const imageUrl = useVisibleVenuePhoto(slot, venueId && !isRecordlessMapSelection(venueId) ? venueId : undefined);
  const placeholder = picture ? <span className="mapVenuePicture">{picture}</span> : undefined;
  return (
    <span ref={slot} className="mapVenueThumbnail" aria-hidden="true">
      {placeholder && !imageUrl ? placeholder : (
        <Suspense fallback={placeholder ?? <MapPin size={20} />}>
          <MapVenueArtwork name={name} imageUrl={imageUrl} placeholder={placeholder} />
        </Suspense>
      )}
    </span>
  );
}
