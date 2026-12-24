// What a Pint Passport stamp may say about a place. The pub id names the city, and an id that
// names none stays unplaced: a stamp never calls a pub a London one by default.

import { CITIES } from "@/lib/cities";
import {
  CITY_VENUE_ID_PREFIX,
  cityIdFromVenueId,
  isNationalBaseVenueId,
  venueCityPrefix,
} from "@/lib/cityVenueIds";
import { venueAreaLabel, type VenueAreaSource } from "@/lib/venueDisplay";

type StampPlace = { name: string; code: string };

export function stampPlace(venueId: string): StampPlace | null {
  if (isNationalBaseVenueId(venueId)) return null;
  const city = cityIdFromVenueId(venueId);
  if (city) return { name: CITIES[city].displayName, code: (CITY_VENUE_ID_PREFIX[city] ?? "").toUpperCase() };
  return venueCityPrefix(venueId) ? null : { name: "London", code: "LDN" };
}

export function stampPubName(venue: { venueId: string; venueName: string }): string {
  const place = stampPlace(venue.venueId);
  return venue.venueName.trim() || (place ? `A pub in ${place.name}` : "A pub");
}

/** Where the listed pubs are: one city, a count of cities, or null when an id names none. */
export function stampPlaces(venueIds: readonly string[]): string | null {
  const names = new Set<string>();
  for (const venueId of venueIds) {
    const place = stampPlace(venueId);
    if (!place) return null;
    names.add(place.name);
  }
  if (names.size === 0) return null;
  return names.size === 1 ? [...names][0]! : `${names.size} cities`;
}

/** The area printed on a pub's beermat, from its public record. */
export function beermatArea(venueId: string, venue: VenueAreaSource): string {
  const locality = venue.locality?.trim();
  const borough = venue.primaryBorough?.trim();
  const specific = locality && !/^(?:london|greater london|unknown|n\/a)$/i.test(locality) && !/[0-9,]/.test(locality);
  if (specific || borough) return venueAreaLabel({ locality: specific ? locality : null, primaryBorough: borough });
  const city = cityIdFromVenueId(venueId);
  return city ? CITIES[city].displayName : "";
}
