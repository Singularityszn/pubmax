import { stations, type GuidePoint, type Station } from "@/lib/stationPageStations";
import { stationSlug } from "@/lib/stationSearch";
export { stations, type GuidePoint, type Station } from "@/lib/stationPageStations";
import walkData from "@/data/station_walk_access.json";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { streetWalkMetres } from "@/lib/stationWalkAccess";
import { isNonPublicVenue, isPubVenueKind } from "@/lib/venueKindFilters";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";
import type { IndexedVenue, VenueRef } from "@/lib/venueIndex";
import type { Venue } from "@/lib/venues";

export { stationSlug };

const walkStationNames = new Set(walkData.stations.map((station) => station.name));

export function stationFromSlug(slug: string): Station | null {
  return stations.find((station) => stationSlug(station.name) === slug) ?? null;
}

// The map can carry a listed pint for a pub whose original detail has none.
// Keep the whole observation together and leave the shared detail cache alone.
export function stationPintVenues(venues: readonly Venue[], index: ReadonlyMap<string, IndexedVenue> | null) {
  if (!index) return venues;
  return venues.map((venue) => {
    if (venue.prices.some((row) => row.price_gbp != null) || comparableVenuePint(venue) !== null) return venue;
    const pin = index.get(venue.id)?.slimVenue;
    if (!pin || pin.retired || pin.measure !== "pint" || !pin.cheapestPint?.trim()) return venue;
    const price = comparableVenuePint(pin);
    if (price === null || pintObservationTime(pin.priceObservedAt) === null) return venue;
    const { cheapestPint, measure, priceSource, priceObservedAt } = pin;
    return { ...venue, cheapestPrice: price, cheapestPint, measure, priceSource, priceObservedAt };
  });
}

export const STATION_RADIUS_METRES = 1000;
/** At or below this many listed pints, a guide is quiet and offers more pubs. */
export const FEW_LISTED_PINTS = 3;
const MORE_PLACES = 6;

export function nearbyStationPubs(station: GuidePoint, venues: readonly Venue[], withinMetres = STATION_RADIUS_METRES) {
  return venues.flatMap((venue) => {
    if (isNonPublicVenue(venue)) return [];
    if (!isPubVenueKind(venue.kind) && !(venue.kind === "bar" && venue.legacyOsmBar)) return [];
    if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) return [];
    const straight = haversineMeters(station.lat, station.lng, venue.latitude, venue.longitude);
    if (straight > withinMetres) return [];
    const price = comparableVenuePint(venue);
    if (price === null) return [];
    const street = walkStationNames.has(station.name)
      ? streetWalkMetres({ lat: venue.latitude, lng: venue.longitude }, station)
      : null;
    return [{ venue, price, distanceMetres: street ?? straight, street: street !== null }];
  }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.venue.name.localeCompare(b.venue.name) || a.venue.id.localeCompare(b.venue.id));
}

/** One key for "The Tap Room", "Tap Room" and "TapRoom". */
export function pubNameKey(name: string) {
  return name.toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]+/g, "");
}

// Different pubs share a name from about 600 m apart, so a repeat must stand closer than that.
const REPEATED_PUB_METRES = 500;

/** Most pubs mapped at an airport are past security. */
export function isAirportStation(station: GuidePoint) {
  return station.name.startsWith("Heathrow");
}

// Map choices are ordered by distance, never included in the price comparison.
// If few pubs have a comparable pint, show the other pubs as well as bars.
export function nearbyStationPlaces(
  station: Station,
  venues: Iterable<VenueRef>,
  selectable: ReadonlySet<string> | null,
  pubs: readonly { venue: { id: string; name: string } }[],
  further: readonly { venue: Venue | { name: string; lat: number; lng: number } }[] = [],
) {
  if (!selectable) return [];
  const ranked = new Set(pubs.map(({ venue }) => venue.id));
  const quiet = ranked.size <= (isAirportStation(station) ? 0 : FEW_LISTED_PINTS);
  const places: { venue: VenueRef; distanceMetres: number }[] = [];
  for (const venue of venues) {
    if (venue.kind !== "bar" && (!quiet || !isPubVenueKind(venue.kind))) continue;
    if (venue.retired || ranked.has(venue.id) || !selectable.has(venue.id) || isNonPublicVenue(venue)) continue;
    const distanceMetres = haversineMeters(station.lat, station.lng, venue.lat, venue.lng);
    if (distanceMetres <= STATION_RADIUS_METRES && !isVerifiedClosedCuratedVenue(venue.id)) places.push({ venue, distanceMetres });
  }
  // These short suggestions show no street address. Keep the nearest match
  // for each display name without merging map records or changing the ranking.
  const names = new Set(pubs.map(({ venue }) => pubNameKey(venue.name)));
  const listedFurther = (place: VenueRef) => further.some(({ venue }) => {
    const [lat, lng] = "lat" in venue ? [venue.lat, venue.lng] : [venue.latitude, venue.longitude];
    return pubNameKey(venue.name) === pubNameKey(place.name)
      && haversineMeters(place.lat, place.lng, lat, lng) <= REPEATED_PUB_METRES;
  });
  return places.sort((a, b) => a.distanceMetres - b.distanceMetres).filter(({ venue }) => {
    const name = pubNameKey(venue.name);
    if (names.has(name) || listedFurther(venue)) return false;
    names.add(name);
    return true;
  }).slice(0, quiet ? MORE_PLACES : 3);
}

/** The other stations, nearest first. */
export function stationsByDistance(station: GuidePoint) {
  return stations
    .filter((other) => other.name !== station.name)
    .map((other) => ({ station: other, distanceMetres: haversineMeters(station.lat, station.lng, other.lat, other.lng) }))
    .sort((a, b) => a.distanceMetres - b.distanceMetres);
}
