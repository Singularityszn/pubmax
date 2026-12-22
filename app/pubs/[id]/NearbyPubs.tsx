import type { Route } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { canonicalBorough, slugifyBorough } from "@/lib/boroughs";
import { CHEAPER_NEARBY_KM, cheaperNearbyFor } from "@/lib/cheaperNearbyMatch";
import { getCity } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { STATION_RADIUS_METRES } from "@/lib/stationPages";
import { stations } from "@/lib/stationPageStations";
import { stationSlug } from "@/lib/stationSearch";
import { lookupCanonicalVenue, readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { readVenuePintDisplays } from "@/lib/venuePintDisplay.server";
import type { Venue } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";

import { withinWait } from "./withinWait";

type NearbyPub = { slim: SlimVenue; metres: number; priceGbp?: number; savingGbp?: number };

const SHOWN_PUBS = 3;
/** A crowded area holds hundreds in range. The nearest ones answer, so the page stays as quick there. */
const COMPARED_PUBS = 40;

/** The pubs in walking range, nearest first. */
export async function nearbyPubs(origin: Venue): Promise<NearbyPub[]> {
  if (!isPublicRankablePub(origin) || isNationalBaseVenueId(origin.id)) return [];
  const index = await readCityVenueIndex(getCity(cityIdFromVenueId(origin.id)));
  if (!index) return [];
  const pubs: NearbyPub[] = [];
  for (const { slimVenue: slim } of index.values()) {
    if (slim.id === origin.id || slim.retired || Math.abs(slim.lat - origin.latitude) > 0.014 ||
        Math.abs(slim.lng - origin.longitude) > 0.028 || !isPublicRankablePub(slim)) continue;
    const metres = haversineKm([origin.longitude, origin.latitude], [slim.lng, slim.lat]) * 1000;
    if (metres > 0 && metres <= CHEAPER_NEARBY_KM * 1000 && !isVerifiedClosedVenue(slim.id)) pubs.push({ slim, metres });
  }
  return pubs.sort((a, b) => a.metres - b.metres || a.slim.id.localeCompare(b.slim.id)).slice(0, COMPARED_PUBS);
}

/**
 * The pubs to show, each at the price of the map and of its own page. A cheaper pub by the rule of
 * `cheaperNearbyFor` leads. An estimate shows as a price and never counts as cheaper.
 */
export async function pricedNearbyPubs(origin: Venue, nearby: Promise<NearbyPub[]>): Promise<NearbyPub[]> {
  const pubs = await nearby;
  if (!pubs.length) return pubs;
  return withinWait(comparePrices(origin, pubs), pubs.slice(0, SHOWN_PUBS));
}

async function comparePrices(origin: Venue, pubs: NearbyPub[]): Promise<NearbyPub[]> {
  const here = await lookupCanonicalVenue(origin.id);
  const slims = pubs.map(({ slim }) => slim);
  const shown = await readVenuePintDisplays(here.status === "found" ? [here.slimVenue, ...slims] : slims, { heldLogs: true });
  const observed = ({ id }: { id: string }) => {
    const pint = shown.get(id);
    return pint && !pint.estimated ? { priceGbp: pint.priceGbp, source: "map price" } : null;
  };
  const cheaper = cheaperNearbyFor<Pick<Venue, "id" | "name" | "kind" | "latitude" | "longitude">>(
    origin, slims.map(({ id, name, kind, lat, lng }) => ({ id, name, kind, latitude: lat, longitude: lng })), observed,
  );
  const ours = observed(origin);
  const isCheaper = ({ slim }: NearbyPub) => slim.id === cheaper?.venueId;
  return [...pubs.filter(isCheaper), ...pubs.filter((pub) => !isCheaper(pub))].slice(0, SHOWN_PUBS).map((pub) => ({
    ...pub,
    priceGbp: shown.get(pub.slim.id)?.priceGbp,
    savingGbp: isCheaper(pub) && ours && cheaper ? ours.priceGbp - cheaper.evidence.priceGbp : undefined,
  }));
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
    { href: `/borough/${slugifyBorough(borough)}` as Route, label: `Cheapest pints in ${borough}` },
    ...(nearest ? [{ href: `/stations/${stationSlug(nearest.name)}` as Route, label: `Pubs near ${nearest.name} station` }] : []),
  ];
}

function savingLabel(savingGbp: number) {
  const pence = Math.round(savingGbp * 100);
  return pence < 100 ? `${pence}p` : formatGbp(savingGbp);
}

function PubRows({ pubs }: { pubs: NearbyPub[] }) {
  return (
    <ul className="pubPage__nearby">
      {pubs.map(({ slim: { id, name }, metres, priceGbp, savingGbp }) => (
        <li key={id}>
          <Link href={`/pubs/${encodeURIComponent(id)}`} prefetch={false}>
            <span>
              <span>{name}</span>
              <small>{savingGbp ? <strong>{savingLabel(savingGbp)} cheaper · </strong> : null}{Math.max(1, Math.round(metres))} m</small>
            </span>
            {priceGbp ? <PintPriceBadge priceGbp={priceGbp} venueId={id} /> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function PricedRows({ priced }: { priced: Promise<NearbyPub[]> }) {
  return <PubRows pubs={await priced} />;
}

/** The rows keep their height and stay hidden until their prices answer, so no row moves under a thumb. */
export default function NearbyPubs({ nearest, priced, finished, guides }: {
  nearest: NearbyPub[];
  priced: Promise<NearbyPub[]>;
  /** The answer for a robot, which reads one list. */
  finished: NearbyPub[] | null;
  guides: ReturnType<typeof pubGuides>;
}) {
  if (!nearest.length && !guides.length) return null;
  return (
    <section className="pubPage__section" aria-labelledby="pub-nearby-title">
      <h2 id="pub-nearby-title">Pubs nearby</h2>
      {nearest.length ? <p className="pubPage__note">Distances are as the crow flies.</p> : null}
      {nearest.length ? finished ? <PubRows pubs={finished} /> : (
        <Suspense fallback={<div className="pubPage__held" aria-hidden="true"><PubRows pubs={nearest.slice(0, SHOWN_PUBS)} /></div>}>
          <PricedRows priced={priced} />
        </Suspense>
      ) : null}
      {guides.length ? (
        <ul className="pubPage__nearby">
          {guides.map(({ href, label }) => (
            <li key={href}>
              <Link<string> href={href} prefetch={false}>{label}</Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
