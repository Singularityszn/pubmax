import { firstHttp } from "@/lib/httpUrl";
import { type Venue } from "@/lib/venues";
import { displayVenueAddress } from "@/lib/venueDisplay";
import { PLACES_REFRESH_DAYS, usablePlacesObservation, placesOpeningHours, type PlacesEnrichmentRecord } from "@/lib/placesEnrichment";

/** Each field keeps its own date; an invalid or future-dated field cannot override another source, and only hours inside the refresh window set open state. */
export function applyPlacesEnrichment(venue: Venue, record: PlacesEnrichmentRecord | null | undefined, now = new Date()): Venue {
  if (!record) return venue;
  const address = usablePlacesObservation(record.formattedAddress, now) && typeof record.formattedAddress.value === "string" && record.formattedAddress.value.trim()
    ? displayVenueAddress(record.formattedAddress.value) : venue.address;
  const website = usablePlacesObservation(record.websiteUri, now) && typeof record.websiteUri.value === "string"
    ? firstHttp(record.websiteUri.value) || venue.website : venue.website;
  const openingHours = placesOpeningHours(record, now, PLACES_REFRESH_DAYS);
  return { ...venue, address, website, placesContent: record,
    ...(openingHours ? { openingHours } : {}),
  };
}
