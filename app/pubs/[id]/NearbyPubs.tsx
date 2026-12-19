import Link from "next/link";

import { getCity } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { haversineKm } from "@/lib/haversine";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";

export async function nearbyPubs(origin: Venue) {
  if (!isPublicRankablePub(origin) || isNationalBaseVenueId(origin.id)) return [];
  const index = await readCityVenueIndex(getCity(cityIdFromVenueId(origin.id)));
  if (!index) return [];
  const pubs: { id: string; name: string; metres: number }[] = [];
  for (const { venue } of index.values()) {
    if (venue.id === origin.id || venue.retired || Math.abs(venue.lat - origin.latitude) > 0.01 ||
        Math.abs(venue.lng - origin.longitude) > 0.02 || !isPublicRankablePub(venue)) continue;
    const metres = haversineKm([origin.longitude, origin.latitude], [venue.lng, venue.lat]) * 1000;
    if (metres > 0 && metres <= 1000 && !isVerifiedClosedVenue(venue.id)) pubs.push({ id: venue.id, name: venue.name, metres });
  }
  return pubs.sort((a, b) => a.metres - b.metres || a.id.localeCompare(b.id)).slice(0, 3);
}

export default function NearbyPubs({ pubs }: { pubs: Awaited<ReturnType<typeof nearbyPubs>> }) {
  if (!pubs.length) return null;
  return (
    <section className="pubPage__section" aria-labelledby="pub-nearby-title">
      <h2 id="pub-nearby-title">Pubs nearby</h2>
      <p className="pubPage__note">Distances are as the crow flies.</p>
      <ul className="pubPage__nearby">
        {pubs.map(({ id, name, metres }) => (
          <li key={id}>
            <Link href={`/pubs/${encodeURIComponent(id)}`} prefetch={false}>
              <span>{name}</span>
              <span>{Math.max(1, Math.round(metres))} m</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
