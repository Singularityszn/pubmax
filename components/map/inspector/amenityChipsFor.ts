import { derivedAmenityStatus, type AmenityStatus } from "@/lib/venueTruth";
import type { Venue, VenueAmenityStatus } from "@/lib/venues";

/**
 * The amenity chips this tab may print, in the order a drinker cares about.
 *
 * A curation mark is evidence when it is there and nothing at all when it is
 * not, so it takes `derivedAmenityStatus` rather than a boolean; the pub's own
 * columns take `venueAmenityStatus`, the ONE reading of them. Everything that
 * comes back `unknown` is dropped here, so the row holds only what somebody
 * stated.
 */
export function amenityChipsFor(
  venue: Venue,
  status: VenueAmenityStatus,
): Array<{ key: string; label: string; status: AmenityStatus }> {
  return [
    { key: "nearWater", label: "Near water", status: derivedAmenityStatus(Boolean(venue.curation.nearWater)) },
    { key: "heritage", label: "Heritage", status: derivedAmenityStatus(venue.hasStory) },
    { key: "writerPick", label: "Writer's pick", status: derivedAmenityStatus(Boolean(venue.curation.writerPick)) },
    { key: "beerGarden", label: "Beer garden", status: status.beerGarden },
    { key: "nonAlcoholic", label: "Low or no alcohol", status: status.nonAlcoholic },
    { key: "liveSports", label: "Live sports", status: status.liveSports },
    { key: "food", label: "Serves food", status: status.food },
    { key: "cocktails", label: "Cocktails", status: status.cocktails },
    { key: "pubQuiz", label: "Pub quiz", status: status.pubQuiz },
  ].filter((chip) => chip.status !== "unknown");
}
