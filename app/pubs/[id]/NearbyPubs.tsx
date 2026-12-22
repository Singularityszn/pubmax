import type { Route } from "next";
import Link from "next/link";

import { canonicalBorough, slugifyBorough } from "@/lib/boroughs";
import { getCity } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { haversineKm } from "@/lib/haversine";
import type { SearchPubPage } from "@/lib/searchPubPages.server";
import { STATION_RADIUS_METRES } from "@/lib/stationPages";
import { stations } from "@/lib/stationPageStations";
import { stationSlug } from "@/lib/stationSearch";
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

const boroughGuide = (borough: string) => ({
  href: `/borough/${slugifyBorough(borough)}` as Route, label: `Cheapest pints in ${borough}`,
});

/** A national pub's links go to the other national pages that search may list. */
export function SearchPageLinks({ page }: { page: SearchPubPage }) {
  return <NearbyPubs title="More pubs with drink prices" pubs={page.nearby} guides={page.borough ? [boroughGuide(page.borough)] : []} />;
}

/** The London guides that can list this pub: its borough, and the nearest station whose guide reaches it. */
export function pubGuides(venue: Venue) {
  const borough = isPublicRankablePub(venue) && !cityIdFromVenueId(venue.id) ? canonicalBorough(venue) : null;
  if (!borough) return [];
  const nearest = stations
    .map((station) => ({
      station,
      metres: haversineKm([venue.longitude, venue.latitude], [station.lng, station.lat]) * 1000,
    }))
    .filter(({ metres }) => metres <= STATION_RADIUS_METRES)
    .sort((a, b) => a.metres - b.metres)[0]?.station;
  return [
    boroughGuide(borough),
    ...(nearest ? [{ href: `/stations/${stationSlug(nearest.name)}` as Route, label: `Pubs near ${nearest.name} station` }] : []),
  ];
}

export default function NearbyPubs({ pubs, guides, title = "Pubs nearby" }: {
  pubs: Awaited<ReturnType<typeof nearbyPubs>>;
  guides: ReturnType<typeof pubGuides>;
  title?: string;
}) {
  if (!pubs.length && !guides.length) return null;
  return (
    <section className="pubPage__section" aria-labelledby="pub-nearby-title">
      <h2 id="pub-nearby-title">{title}</h2>
      {pubs.length ? <p className="pubPage__note">Distances are as the crow flies.</p> : null}
      <ul className="pubPage__nearby">
        {pubs.map(({ id, name, metres }) => (
          <li key={id}>
            <Link href={`/pubs/${encodeURIComponent(id)}`} prefetch={false}>
              <span>{name}</span>
              <span>{metres < 1000 ? `${Math.max(1, Math.round(metres))} m` : `${(metres / 1000).toFixed(1)} km`}</span>
            </Link>
          </li>
        ))}
        {guides.map(({ href, label }) => (
          <li key={href}>
            <Link<string> href={href} prefetch={false}>{label}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
