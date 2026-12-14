import stationData from "@/data/tfl_station_zones.json";
import stationPageData from "@/data/station_page_stations.json";
import walkData from "@/data/station_walk_access.json";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { streetWalkMetres } from "@/lib/stationWalkAccess";
import { isNonPublicVenueName, isPubVenueKind } from "@/lib/venueKindFilters";
import type { IndexedVenue, VenueRef } from "@/lib/venueIndex";
import type { Venue } from "@/lib/venues";

export type Station = { name: string; lat: number; lng: number; zone: number };

export function stationSlug(name: string): string {
  return name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const stationPageNames = new Set(stationPageData.stations);
export const stations: Station[] = stationData.stations.filter((station) => stationPageNames.has(station.name));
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

const STATION_RADIUS_METRES = 1000;

export function nearbyStationPubs(station: Station, venues: readonly Venue[]) {
  return venues.flatMap((venue) => {
    if (isNonPublicVenueName(venue.name)) return [];
    if (!isPubVenueKind(venue.kind) && !(venue.kind === "bar" && venue.legacyOsmBar)) return [];
    if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) return [];
    const straight = haversineMeters(station.lat, station.lng, venue.latitude, venue.longitude);
    if (straight > STATION_RADIUS_METRES) return [];
    const price = comparableVenuePint(venue);
    if (price === null) return [];
    const street = walkStationNames.has(station.name)
      ? streetWalkMetres({ lat: venue.latitude, lng: venue.longitude }, station)
      : null;
    return [{ venue, price, distanceMetres: street ?? straight, street: street !== null }];
  }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.venue.name.localeCompare(b.venue.name) || a.venue.id.localeCompare(b.venue.id));
}

// Map choices are ordered by distance, never included in the price comparison.
// If there are no comparable pints, show nearby pubs as well as bars.
export function nearbyStationPlaces(
  station: Station,
  venues: Iterable<VenueRef>,
  selectable: ReadonlySet<string> | null,
  pubs: ReturnType<typeof nearbyStationPubs>,
) {
  if (!selectable) return [];
  const ranked = new Set(pubs.map(({ venue }) => venue.id));
  const places: { venue: VenueRef; distanceMetres: number }[] = [];
  for (const venue of venues) {
    if (venue.kind !== "bar" && (ranked.size || !isPubVenueKind(venue.kind))) continue;
    if (venue.retired || ranked.has(venue.id) || !selectable.has(venue.id) || isNonPublicVenueName(venue.name)) continue;
    const distanceMetres = haversineMeters(station.lat, station.lng, venue.lat, venue.lng);
    if (distanceMetres <= STATION_RADIUS_METRES) places.push({ venue, distanceMetres });
  }
  // These short suggestions show no street address. Keep the nearest match
  // for each display name without merging map records or changing the ranking.
  const names = new Set(pubs.map(({ venue }) => venue.name));
  return places.sort((a, b) => a.distanceMetres - b.distanceMetres).filter(({ venue }) => {
    if (names.has(venue.name)) return false;
    names.add(venue.name);
    return true;
  }).slice(0, 3);
}

// Do not widen an empty guide's 1 km radius. Offer a separate guide only
// when the other station is close and has a price comparison of its own.
export function nearbyPricedStation(station: Station, venues: readonly Venue[]) {
  const nearby = stations
    .map((other) => ({ other, distanceMetres: haversineMeters(station.lat, station.lng, other.lat, other.lng) }))
    .filter(({ other, distanceMetres }) => other.name !== station.name && distanceMetres <= 3000)
    .sort((a, b) => a.distanceMetres - b.distanceMetres);
  const match = nearby.find(({ other }) => nearbyStationPubs(other, venues).length > 0);
  return match && { name: match.other.name, slug: stationSlug(match.other.name), distanceMetres: match.distanceMetres };
}
