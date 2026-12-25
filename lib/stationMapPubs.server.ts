import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { samePremises } from "@/lib/londonBasePubs.server";
import { isAirportStation } from "@/lib/stationPages";
import type { Station } from "@/lib/stationPageStations";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

const METRES_PER_DEGREE = 111_000;
const SAME_NAME_METRES = 1000;
const NEAR_NAME_METRES = 100;

/** Of two pins on one spot, the newer listed pint keeps the place. */
function outranks(a: UkBasePub, b: UkBasePub) {
  const [aDay, bDay] = [a.listedPint?.[1] ?? "", b.listedPint?.[1] ?? ""];
  return aDay === bDay ? a.id < b.id : aDay > bDay;
}

function plainWords(name: string) {
  return ` ${name.toLowerCase().replace(/^the /, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

const squash = (name: string) => name.replaceAll(" ", "");

/** One pub can trade under a longer or shorter name, such as The George and The George and Dragon. */
function nameOpensOther(a: string, b: string) {
  return a.startsWith(b) || b.startsWith(a);
}

/**
 * The national map's pubs near a station that the curated list does not hold.
 * A pin that could be a second record of another pub stays out, because one pub
 * must not appear twice. A shared name only ever removes a pin.
 */
export async function stationMapPubs(station: Station, curated: readonly Venue[], withinMetres: number): Promise<UkBasePub[]> {
  if (isAirportStation(station)) return [];
  const { lat, lng } = station;
  const latRange = (withinMetres * 1.1) / METRES_PER_DEGREE;
  const lngRange = latRange / Math.cos((lat * Math.PI) / 180);
  const pubs = (await ukBasePubsInBounds({
    south: lat - latRange, north: lat + latRange, west: lng - lngRange, east: lng + lngRange,
  })).filter((pub) => !pub.curatedVenueId && !pub.unnamed && canonicalBundledVenueId(pub.id) === pub.id && isPublicRankablePub(pub));
  const held = curated
    .filter((venue) => Math.abs(venue.latitude - lat) < latRange * 2 && Math.abs(venue.longitude - lng) < lngRange * 2)
    .map((venue) => ({ lat: venue.latitude, lng: venue.longitude, name: plainWords(venue.name) }));
  const heldNear = (pub: UkBasePub) => held.some((venue) => {
    if (samePremises(venue, pub)) return true;
    const name = plainWords(pub.name);
    const metres = haversineMeters(venue.lat, venue.lng, pub.lat, pub.lng);
    return squash(venue.name) === squash(name) ? metres <= SAME_NAME_METRES : metres <= NEAR_NAME_METRES && nameOpensOther(venue.name, name);
  });
  return pubs.filter((pub) =>
    haversineMeters(lat, lng, pub.lat, pub.lng) <= withinMetres
    && !heldNear(pub)
    && !pubs.some((other) => other !== pub && samePremises(other, pub) && outranks(other, pub)));
}
