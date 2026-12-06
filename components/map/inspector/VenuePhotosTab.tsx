import VenuePhotoWall from "@/components/venue/VenuePhotoWall";
import type { Venue } from "@/lib/venues";
import type { TabKey } from "@/lib/venueInspectorTabs";

/** The pub's community photo wall, at the foot of Overview. */
export default function VenuePhotosTab({ venue, tab }: { venue: Venue; tab: TabKey }) {
  return (
    <div className="venueTabPanel" hidden={tab !== "overview"}>
      <VenuePhotoWall venueId={venue.id} venueName={venue.name} />
    </div>
  );
}
