import { lazy, Suspense, useRef, type RefObject } from "react";
import { MapPin } from "lucide-react";

import { isRecordlessMapSelection } from "@/lib/pubMap";
import { useVisibleVenue } from "@/components/media/useVisibleVenuePhoto";

import "./mapVenueThumbnail.css";

const MapVenueArtwork = lazy(() => import("./MapVenueArtwork").catch(() => ({
  default: () => <MapPin size={20} />,
})));

export default function MapVenueThumbnail({ name, venueId, photoOnlyAt }: {
  name: string;
  venueId?: string;
  /** A row without a picture has no tile to observe. Watch the name instead. */
  photoOnlyAt?: RefObject<HTMLElement | null>;
}) {
  const slot = useRef<HTMLSpanElement>(null);
  const venue = useVisibleVenue(photoOnlyAt ?? slot, venueId && !isRecordlessMapSelection(venueId) ? venueId : undefined);
  const imageUrl = venue?.imageUrl || undefined;
  if (photoOnlyAt && (!imageUrl || venue?.id !== venueId)) return null;
  return (
    <span ref={slot} className="mapVenueThumbnail" aria-hidden="true">
      <Suspense fallback={photoOnlyAt ? null : <MapPin size={20} />}>
        <MapVenueArtwork name={name} imageUrl={imageUrl} photoOnly={Boolean(photoOnlyAt)} />
      </Suspense>
    </span>
  );
}
