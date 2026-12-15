import "server-only";

import { getCity } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { landmarksForCityAsync } from "@/lib/cityStoryCatalog.async";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";

const walks = [
  { city: "manchester", place: "afflecks", id: "venue-mcr-1rcu4en" },
  { city: "liverpool", place: "ropewalks", id: "venue-liv-102x4fm" },
  { city: "glasgow", place: "ashton-lane", id: "venue-glw-rapd3s" },
] as const;

export async function pubSwaps() {
  const guides = await Promise.all(walks.map(async ({ city, place, id }) => {
    const region = getCity(city);
    const [index, places] = await Promise.all([readCityVenueIndex(region), landmarksForCityAsync(city)]);
    const pin = index?.get(id)?.slimVenue;
    const landmark = places.find((item) => item.id === place);
    if (!landmark || !pin || pin.id !== id || pin.retired || !isPublicRankablePub(pin)) return [];
    const [lng, lat] = landmark.coordinates;
    const metres = haversineMeters(lat, lng, pin.lat, pin.lng);
    if (!Number.isFinite(metres) || metres > 1_000) return [];
    return [{
      city,
      cityName: region.displayName,
      name: landmark.name,
      pub: pin.name,
      placeHref: cityAwareMapPath(city, new URLSearchParams({ landmark: place })),
      pubHref: venueMapUrl(id),
      walkHref: venueDirectionsUrl(pin, { lat, lng }, { mode: "walking" }),
    }];
  }));
  return guides.flat();
}
