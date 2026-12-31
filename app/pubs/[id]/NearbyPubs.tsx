import type { Route } from "next";
import Link from "next/link";
import { Suspense } from "react";

import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { canonicalBorough } from "@/lib/boroughs";
import { CHEAPER_NEARBY_KM } from "@/lib/cheaperNearbyLimits";
import { cheaperNearbyFor } from "@/lib/cheaperNearbyMatch";
import { formatPintMoney } from "@/lib/formatGbp";
import { getCity } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { haversineKm } from "@/lib/haversine";
import { STATION_RADIUS_METRES } from "@/lib/stationPages";
import { stations } from "@/lib/stationPageStations";
import { stationDisplayName, stationSlug } from "@/lib/stationSearch";
import { lookupCanonicalVenue, readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { readVenuePintDisplays, type VenuePintDisplay } from "@/lib/venuePintDisplay.server";
import type { Venue } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";

import { withinWait } from "@/lib/withinWait";

export type NearbyPub = { slim: SlimVenue; metres: number; priceGbp?: number; savingGbp?: number };

const SHOWN_PUBS = 3;
/** A little under the true length, so the box never cuts into the circle. */
const KM_PER_DEGREE = 111;
/** A crowded area holds hundreds in range. The nearest ones nearly always hold the answer, so the rest are priced only when they do not. */
const FIRST_COMPARED = 40;

/** The pubs in walking range, nearest first. */
export async function nearbyPubs(origin: Venue): Promise<NearbyPub[]> {
  if (!isPublicRankablePub(origin) || isNationalBaseVenueId(origin.id)) return [];
  const index = await readCityVenueIndex(getCity(cityIdFromVenueId(origin.id)));
  if (!index) return [];
  const latitudeRange = CHEAPER_NEARBY_KM / KM_PER_DEGREE;
  const longitudeRange = latitudeRange / Math.cos((origin.latitude * Math.PI) / 180);
  const pubs: NearbyPub[] = [];
  for (const { slimVenue: slim } of index.values()) {
    if (slim.id === origin.id || slim.retired || Math.abs(slim.lat - origin.latitude) > latitudeRange ||
        Math.abs(slim.lng - origin.longitude) > longitudeRange || !isPublicRankablePub(slim)) continue;
    const metres = haversineKm([origin.longitude, origin.latitude], [slim.lng, slim.lat]) * 1000;
    if (metres > 0 && metres <= CHEAPER_NEARBY_KM * 1000 && !isVerifiedClosedVenue(slim.id)) pubs.push({ slim, metres });
  }
  return pubs.sort((a, b) => a.metres - b.metres || a.slim.id.localeCompare(b.slim.id));
}

/**
 * The nearest pubs, each at the price of the map and of its own page. A cheaper pub by the rule of
 * `cheaperNearbyFor` comes first, and `cheaperOf` reads it. An estimate shows as a price and never counts as cheaper.
 */
export async function pricedNearbyPubs(origin: Venue, nearby: Promise<NearbyPub[]>): Promise<NearbyPub[]> {
  const pubs = await nearby;
  if (!pubs.length) return pubs;
  return withinWait(comparePrices(origin, pubs), pubs.slice(0, SHOWN_PUBS));
}

async function comparePrices(origin: Venue, pubs: NearbyPub[]): Promise<NearbyPub[]> {
  const here = await lookupCanonicalVenue(origin.id);
  const read = (some: NearbyPub[]) => readVenuePintDisplays(
    [...(here.status === "found" ? [here.slimVenue] : []), ...some.map(({ slim }) => slim)], { heldLogs: true },
  );
  const first = pubs.slice(0, FIRST_COMPARED);
  const rest = pubs.slice(FIRST_COMPARED);
  const shown = await read(first);
  let saving = cheaperPub(origin, first, shown);
  const own = shown.get(origin.id);
  if (!saving && rest.length && own && !own.estimated) saving = cheaperPub(origin, rest, await read(rest));
  const priced = pubs.filter(({ slim }) => slim.id !== saving?.slim.id).slice(0, SHOWN_PUBS)
    .map((pub) => ({ ...pub, priceGbp: shown.get(pub.slim.id)?.priceGbp }));
  return saving ? [saving, ...priced] : priced;
}

export function cheaperOf(pubs: NearbyPub[]): NearbyPub | undefined {
  return pubs.find(({ savingGbp }) => savingGbp);
}

export function metresLabel(metres: number): string {
  return `${Math.max(1, Math.round(metres))}\u00a0m`;
}

function cheaperPub(origin: Venue, pubs: NearbyPub[], shown: ReadonlyMap<string, VenuePintDisplay>): NearbyPub | null {
  const observed = ({ id }: { id: string }) => {
    const pint = shown.get(id);
    return pint && !pint.estimated ? { priceGbp: pint.priceGbp, source: "map price" } : null;
  };
  const cheaper = cheaperNearbyFor<Pick<Venue, "id" | "name" | "kind" | "latitude" | "longitude">>(
    origin, pubs.map(({ slim: { id, name, kind, lat, lng } }) => ({ id, name, kind, latitude: lat, longitude: lng })), observed,
  );
  const pub = pubs.find(({ slim }) => slim.id === cheaper?.venueId);
  const ours = observed(origin);
  if (!pub || !cheaper || !ours) return null;
  const { priceGbp } = cheaper.evidence;
  return { ...pub, priceGbp, savingGbp: ours.priceGbp - priceGbp };
}

/** The London guides that can list this pub: its borough, and the nearest station whose guide reaches it. */
export function pubGuides(venue: Venue) {
  const borough = isPublicRankablePub(venue) && !cityIdFromVenueId(venue.id) ? canonicalBorough(venue) : null;
  if (!borough) return { borough, station: null };
  const nearest = stations
    .map((station) => ({
      station,
      metres: haversineKm([venue.longitude, venue.latitude], [station.lng, station.lat]) * 1000,
    }))
    .filter(({ metres }) => metres <= STATION_RADIUS_METRES)
    .sort((a, b) => a.metres - b.metres)[0]?.station;
  return { borough, station: nearest ?? null };
}

function PubRows({ pubs, held = false }: { pubs: NearbyPub[]; held?: boolean }) {
  return (
    <ul className="pubPage__nearby">
      {pubs.map(({ slim: { id, name }, metres, priceGbp, savingGbp }) => (
        <li key={id}>
          <Link href={`/pubs/${encodeURIComponent(id)}`} prefetch={false}>
            <span>
              <span>{name}</span>
              <small>{savingGbp ? <strong>{formatPintMoney(savingGbp)} cheaper · </strong> : null}{metresLabel(metres)}</small>
            </span>
            {priceGbp ? <PintPriceBadge priceGbp={priceGbp} venueId={id} /> : held ? <PriceBadge><span data-line="£0.00" /></PriceBadge> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** When the line at the top names the cheaper pub, the list leaves it out, unless no other pub can fill its row. */
function listedPubs(pubs: NearbyPub[], cheaperOnTop: boolean) {
  const others = pubs.filter((pub) => pub !== cheaperOf(pubs));
  return (cheaperOnTop && others.length >= SHOWN_PUBS ? others : pubs).slice(0, SHOWN_PUBS);
}

async function PricedRows({ priced, cheaperOnTop }: { priced: Promise<NearbyPub[]>; cheaperOnTop: boolean }) {
  return <PubRows pubs={listedPubs(await priced, cheaperOnTop)} />;
}

/** The rows keep their height and stay hidden until their prices answer, so no row moves under a thumb. */
export default function NearbyPubs({ nearest, priced, finished, station, cheaperOnTop }: {
  nearest: NearbyPub[];
  priced: Promise<NearbyPub[]>;
  /** The answer for a robot, which reads one list. */
  finished: NearbyPub[] | null;
  station: ReturnType<typeof pubGuides>["station"];
  cheaperOnTop: boolean;
}) {
  if (!nearest.length && !station) return null;
  return (
    <section className="pubPage__section" aria-labelledby="pub-nearby-title">
      <h2 id="pub-nearby-title">Pubs nearby</h2>
      {nearest.length ? <p className="pubPage__note">Distances are as the crow flies.</p> : null}
      {nearest.length ? finished ? <PubRows pubs={listedPubs(finished, cheaperOnTop)} /> : (
        <Suspense fallback={<div className="pubPage__held" aria-hidden="true"><PubRows pubs={nearest.slice(0, SHOWN_PUBS)} held /></div>}>
          <PricedRows priced={priced} cheaperOnTop={cheaperOnTop} />
        </Suspense>
      ) : null}
      {station ? (
        <ul className="pubPage__nearby">
          <li><Link<string> href={`/stations/${stationSlug(station.name)}` as Route} prefetch={false}>Pubs near {stationDisplayName(station.name)}</Link></li>
        </ul>
      ) : null}
    </section>
  );
}
