import type { Route } from "next";
import { enabledCityContainingPoint } from "@/lib/cities";
import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";
import { displayUkPlaceName, isPublishableUkPlaceName } from "@/lib/ukPlaceName.mjs";

// Every page loads this file through the navigation. Keep the place index and its search in ukPlaceSearch.ts.

export type UkPlaceMapArrival = {
  currency?: "EUR";
  name: string;
  lat: number;
  lng: number;
};

export const UK_PLACE_MAP_ZOOM = 12.5;

export function parseUkPlaceMapArrival(
  search: string | URLSearchParams,
): UkPlaceMapArrival | null {
  const params =
    typeof search === "string"
      ? new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
      : search;
  const name = displayUkPlaceName(params.get("place") ?? "");
  const rawLat = params.get("lat");
  const rawLng = params.get("lng");
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (
    !isPublishableUkPlaceName(name) ||
    rawLat === null ||
    rawLng === null ||
    rawLat.trim() === "" ||
    rawLng.trim() === "" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !inPubMapBounds(lat, lng) ||
    // A point inside a curated city IS that city: answering it as an uncovered
    // place strips the chrome that does answer there.
    enabledCityContainingPoint(lat, lng) !== null
  ) {
    return null;
  }
  return { name, lat, lng };
}

export function ukPlaceMapUrl(place: UkPlaceMapArrival): Route {
  const params = new URLSearchParams({
    place: place.name,
    lat: String(place.lat),
    lng: String(place.lng),
  });
  return `/map?${params.toString()}`;
}

export function ukPlaceMapView(
  arrival: UkPlaceMapArrival,
  cityView: { pitch?: number; bearing?: number },
): {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
} {
  return {
    center: [arrival.lng, arrival.lat],
    zoom: UK_PLACE_MAP_ZOOM,
    pitch: cityView.pitch ?? 0,
    bearing: cityView.bearing ?? 0,
  };
}
