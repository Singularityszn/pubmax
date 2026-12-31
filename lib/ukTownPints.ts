// UK and Irish town pages at /places/{town}: which listed pints belong to which town.
//
// A pub belongs to a town by its map position. It stands within TOWN_RADIUS_KM
// of the town's centre, and then its recorded address decides between
// neighbours. An address that names a place must name this town, so a pub
// addressed in Gateshead never reaches the Newcastle page. A pub whose address
// names no place goes to its nearest town, and that town must be the place the
// other pubs in its postcode district name most.
//
// Pure. scripts/build_uk_town_pints.ts supplies the data at build time.

import type { Route } from "next";

import { cityLandingRoute, type BeerPrices } from "@/lib/cityPintLanding";
import { haversineKm } from "@/lib/haversine";
import { normaliseUkPlaceQuery, type UkPlace } from "@/lib/ukPlaceSearch";
import { slugifyVenueName } from "@/lib/venueNameSlug";

const TOWN_RADIUS_KM = 5;
/** Pubs whose address names a place, before it counts as a town that can hold others. */
const TOWN_MIN_NAMED_PUBS = 15;
/** How far from a centre an address may still name that town and not another of the same name. */
const SAME_NAME_KM = 30;
/** The first release publishes this many UK towns, the most listed pubs first. */
export const TOWN_PAGE_LIMIT = 40;
/** The place index gives every Irish settlement one kind, "place", and this context. */
export const IRISH_PLACE_CONTEXT = "Ireland";
const NEARBY_KM = 60;
const NEARBY_LIMIT = 6;

/** Two names in address records for one town. */
const TOWN_ALIASES: ReadonlyMap<string, string> = new Map([["kingston upon hull", "hull"]]);

export type TownPint = {
  id: string;
  name: string;
  address: string;
  locality: string | null;
  lat: number;
  lng: number;
  /** Euros at an Irish pub (currencyForVenueId), pounds elsewhere. */
  priceGbp: number;
  drink: string | null;
  observedOn: string;
  /** Only the beers enough of the town's pubs list for a page. */
  beers?: BeerPrices;
};

type TownLink = { href: Route; name: string };
export type TownPints = { slug: string; name: string; lat: number; lng: number; nearby: TownLink[]; pubs: TownPint[] };

/** One mapped pub's address record, priced or not. */
export type TownAddress = { lat: number; lng: number; locality: string | null; postcode: string | null };

type Town = Pick<UkPlace, "name" | "lat" | "lng" | "context"> & { key: string };

function townKey(name: string): string {
  const key = normaliseUkPlaceQuery(name);
  return TOWN_ALIASES.get(key) ?? key;
}

const kmBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  haversineKm([a.lng, a.lat], [b.lng, b.lat]);

const district = (postcode: string | null) => postcode?.trim().split(/\s+/)[0]?.toUpperCase() || null;

function townsFrom(places: readonly UkPlace[], addresses: readonly TownAddress[]): Map<string, Town[]> {
  const named = new Map<string, TownAddress[]>();
  for (const address of addresses) {
    if (!address.locality) continue;
    const key = townKey(address.locality);
    named.set(key, [...(named.get(key) ?? []), address]);
  }
  const towns = new Map<string, Town[]>();
  for (const place of places) {
    // The index names an alias as a place of its own. The town keeps one centre.
    const settlement = place.kind === "city" || place.kind === "town" || (place.kind === "place" && place.context === IRISH_PLACE_CONTEXT);
    if (!settlement || TOWN_ALIASES.has(place.search)) continue;
    const own = (named.get(place.search) ?? []).filter((address) => kmBetween(place, address) < SAME_NAME_KM);
    if (own.length < TOWN_MIN_NAMED_PUBS) continue;
    const { name, lat, lng, context } = place;
    towns.set(place.search, [...(towns.get(place.search) ?? []), { name, lat, lng, context, key: place.search }]);
  }
  return towns;
}

/** The town that addresses in each postcode district name most. CF64 is Penarth, not Cardiff. */
function townByDistrict(addresses: readonly TownAddress[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const { locality, postcode } of addresses) {
    const code = district(postcode);
    if (!locality || !code) continue;
    const names = counts.get(code) ?? new Map<string, number>();
    names.set(townKey(locality), (names.get(townKey(locality)) ?? 0) + 1);
    counts.set(code, names);
  }
  return new Map([...counts].flatMap(([code, names]) => {
    const [most] = [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return most ? [[code, most[0]] as const] : [];
  }));
}

function nearest(point: { lat: number; lng: number }, towns: readonly Town[]): Town | null {
  let best: { town: Town; km: number } | null = null;
  for (const town of towns) {
    const km = kmBetween(point, town);
    if (km <= TOWN_RADIUS_KM && (!best || km < best.km)) best = { town, km };
  }
  return best?.town ?? null;
}

/** Each town with the listed pints that belong to it, in no order. */
export function groupTownPints(
  places: readonly UkPlace[],
  addresses: readonly TownAddress[],
  pints: readonly (TownPint & { postcode: string | null })[],
): { town: Pick<Town, "name" | "lat" | "lng" | "context">; pubs: TownPint[] }[] {
  const towns = townsFrom(places, addresses);
  const all = [...towns.values()].flat();
  const districtTown = townByDistrict(addresses);
  const members = new Map<Town, TownPint[]>();
  for (const { postcode, ...pub } of pints) {
    const town = nearest(pub, pub.locality ? towns.get(townKey(pub.locality)) ?? [] : all);
    if (!town) continue;
    const code = district(postcode);
    if (!pub.locality && code && (districtTown.get(code) ?? town.key) !== town.key) continue;
    members.set(town, [...(members.get(town) ?? []), pub]);
  }
  return [...members].map(([{ name, lat, lng, context }, pubs]) => ({ town: { name, lat, lng, context }, pubs }));
}

/** The town's address segment. A second town of one name adds its postcode area. */
export function townSlug(town: { name: string; context: string }, taken: ReadonlySet<string>): string {
  const slug = slugifyVenueName(town.name);
  return taken.has(slug) ? `${slug}-${town.context.toLowerCase()}` : slug;
}

/** The closest other guides, so a reader near an edge can cross it. */
export function nearbyTownLinks(
  from: { slug: string; lat: number; lng: number },
  guides: readonly { slug: string; name: string; lat: number; lng: number }[],
): TownLink[] {
  return guides
    .filter(({ slug }) => slug !== from.slug)
    .map((guide) => ({ guide, km: kmBetween(from, guide) }))
    .filter(({ km }) => km <= NEARBY_KM)
    .sort((a, b) => a.km - b.km || a.guide.name.localeCompare(b.guide.name, "en-GB"))
    .slice(0, NEARBY_LIMIT)
    .map(({ guide }) => ({ href: cityLandingRoute(guide.slug), name: guide.name }));
}
