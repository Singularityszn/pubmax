import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { samePremises } from "@/lib/londonBasePubs.server";
import type { Station } from "@/lib/stationPageStations";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

const METRES_PER_DEGREE = 111_000;

/** Of two pins on one spot, the newer listed pint keeps the place. */
function outranks(a: UkBasePub, b: UkBasePub) {
  const [aDay, bDay] = [a.listedPint?.[1] ?? "", b.listedPint?.[1] ?? ""];
  return aDay === bDay ? a.id < b.id : aDay > bDay;
}

function plainName(name: string) {
  return name.toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]/g, "");
}

/**
 * The national map's pubs near a station that the curated list does not hold.
 * A pin that could be a second record of another pub stays out, because one pub
 * must not appear twice. A shared name only ever removes a pin.
 */
export async function stationMapPubs(station: Station, curated: readonly Venue[], withinMetres: number): Promise<UkBasePub[]> {
  // Most pubs mapped at an airport are past security.
  if (station.name.startsWith("Heathrow")) return [];
  const { lat, lng } = station;
  const latRange = (withinMetres * 1.1) / METRES_PER_DEGREE;
  const lngRange = latRange / Math.cos((lat * Math.PI) / 180);
  const pubs = (await ukBasePubsInBounds({
    south: lat - latRange, north: lat + latRange, west: lng - lngRange, east: lng + lngRange,
  })).filter((pub) => !pub.curatedVenueId && !pub.unnamed && canonicalBundledVenueId(pub.id) === pub.id && isPublicRankablePub(pub));
  const held = curated
    .filter((venue) => Math.abs(venue.latitude - lat) < latRange * 2 && Math.abs(venue.longitude - lng) < lngRange * 2)
    .map((venue) => ({ lat: venue.latitude, lng: venue.longitude, name: plainName(venue.name) }));
  return pubs.filter((pub) =>
    haversineMeters(lat, lng, pub.lat, pub.lng) <= withinMetres
    && !held.some((venue) => samePremises(venue, pub)
      || (venue.name === plainName(pub.name) && haversineMeters(venue.lat, venue.lng, pub.lat, pub.lng) <= 1000))
    && !pubs.some((other) => other !== pub && samePremises(other, pub) && outranks(other, pub)));
}
