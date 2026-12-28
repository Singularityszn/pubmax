import { firstHttp } from "@/lib/httpUrl";
import { type Venue } from "@/lib/venues";
import { displayVenueAddress } from "@/lib/venueDisplay";
import { PLACES_REFRESH_DAYS, usablePlacesObservation, placesOpeningHours, type PlacesEnrichmentRecord } from "@/lib/placesEnrichment";

/** Each field keeps its own date; an invalid or future-dated field cannot override another source, and only hours inside the refresh window set open state. */
export function applyPlacesEnrichment(venue: Venue, record: PlacesEnrichmentRecord | null | undefined, now = new Date()): Venue {
  if (!record) return venue;
  const suppliedAddress = usablePlacesObservation(record.formattedAddress, now) && typeof record.formattedAddress.value === "string" && record.formattedAddress.value.trim()
    ? displayVenueAddress(record.formattedAddress.value) : undefined;
  // Fuller's identifies London's Pride as airside and The Queen's Arms as landside.
  // https://www.fullers.co.uk/corporate/media-and-pr/press-releases/queens-arms
  const wrongSide = venue.id === "venue-5c11ce" && venue.name === "London's Pride" &&
    suppliedAddress === "Queens Terminal, T2, Landside, Heathrow Airport, London TW6 1EW, UK";
  const address = wrongSide ? "Terminal 2, after security, Heathrow Airport, London TW6 1EW" : suppliedAddress ?? venue.address;
  // Credit only the fields we actually copied. Keep the original observation intact.
  const placesContent = wrongSide ? { ...record, formattedAddress: undefined } : record;
  const website = usablePlacesObservation(record.websiteUri, now) && typeof record.websiteUri.value === "string"
    ? firstHttp(record.websiteUri.value) || venue.website : venue.website;
  const openingHours = placesOpeningHours(record, now, PLACES_REFRESH_DAYS);
  return { ...venue, address, website, placesContent,
    ...(openingHours ? { openingHours } : {}),
  };
}
