// What a Pint Passport stamp may say about a place. The pub id names the city, and an id that
// names none stays unplaced: a stamp never calls a pub a London one by default.

import { CITIES } from "@/lib/cities";
import {
  CITY_VENUE_ID_PREFIX,
  cityIdFromVenueId,
  isNationalBaseVenueId,
  venueCityPrefix,
} from "@/lib/cityVenueIds";
import { readableVenueAddress, venueAreaLabel, type VenueAreaSource } from "@/lib/venueDisplay";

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

const NUMBER_ONLY = /^(?:(?:unit|shop|no\.?)\s+)?\d+[a-z]?(?:[\s/&–-]+\d+[a-z]?)*$/i;
const NOT_A_STREET = /^(?:greater london|london|uk|united kingdom)$|\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}$/i;

/** The number and street for the line under a stamp's photo. Records often split the two with a comma. */
export function stampStreet(address: string | undefined, name: string): string {
  const parts = readableVenueAddress(address ?? "").split(", ")
    .filter((part) => part && part.toLowerCase() !== name.toLowerCase());
  let at = Math.max(0, parts.findIndex((part) => /^\d/.test(part)));
  let line = parts[at] ?? "";
  while (line && NUMBER_ONLY.test(parts[at]!)) {
    const next = parts[at + 1];
    if (!next || NOT_A_STREET.test(next)) return "";
    line += `${/^\d/.test(line) && !/^\d/.test(next) ? " " : ", "}${next}`;
    at += 1;
  }
  return line;
}
