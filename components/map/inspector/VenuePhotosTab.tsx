import { lazyPanel } from "@/components/map/lazyPanel";
import type { Venue } from "@/lib/venues";
import type { TabKey } from "@/lib/venueInspectorTabs";

const VenuePhotoWall = lazyPanel(() => import("@/components/venue/VenuePhotoWall"), "Couldn't load photos.");

/** The pub's community photo wall, at the foot of Overview. */
export default function VenuePhotosTab({ venue, tab }: { venue: Venue; tab: TabKey }) {
  return (
    <div className="venueTabPanel" hidden={tab !== "overview"}>
      <VenuePhotoWall venueId={venue.id} venueName={venue.name} />
    </div>
  );
}
