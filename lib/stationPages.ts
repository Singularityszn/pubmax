import stationData from "@/data/tfl_station_zones.json";
import stationPageData from "@/data/station_page_stations.json";
import walkData from "@/data/station_walk_access.json";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { streetWalkMetres } from "@/lib/stationWalkAccess";
import { isNonPublicVenueName, isPubVenueKind } from "@/lib/venueKindFilters";
import { venuePriceEvidence } from "@/lib/venuePriceEvidence";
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

export function nearbyStationPubs(station: Station, venues: readonly Venue[]) {
  return venues.flatMap((venue) => {
    if (isNonPublicVenueName(venue.name)) return [];
    if (!isPubVenueKind(venue.kind) && !(venue.kind === "bar" && venue.legacyOsmBar)) return [];
    if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) return [];
    const straight = haversineMeters(station.lat, station.lng, venue.latitude, venue.longitude);
    if (straight > 1000) return [];
    const price = comparableVenuePint(venue);
    if (price === null || venuePriceEvidence(venue, price, true).servingSize !== "Pint") return [];
    const street = walkStationNames.has(station.name)
      ? streetWalkMetres({ lat: venue.latitude, lng: venue.longitude }, station)
      : null;
    return [{ venue, price, distanceMetres: street ?? straight, street: street !== null }];
  }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.venue.name.localeCompare(b.venue.name) || a.venue.id.localeCompare(b.venue.id));
}
