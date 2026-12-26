import "server-only";

import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { listEnabledCities } from "@/lib/cities";
import { isComparisonPub } from "@/lib/comparisonPubs.server";
import { extractPostcode } from "@/lib/foodHygiene";
import { haversineKm } from "@/lib/haversine";
import { londonDayKey } from "@/lib/londonHour";
import { londonBoroughAt } from "@/lib/londonBasePubs.server";
import { searchableLondonMenus } from "@/lib/londonMenuSearch.server";
import { mapSearchPostcode } from "@/lib/mapSearchIndex";
import { NEAR_NAME_OWNER_RADIUS_M } from "@/lib/outerLondonOwnership.mjs";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import type { SearchPubPage } from "@/lib/searchPubPages.server";
import { newestReadDate } from "@/lib/sitemapLastModified";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukPlacesNamed } from "@/lib/ukPlaceIndex.server";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { namesLikelySamePub, normalizeVenueIdentityName } from "@/scripts/lib/venueCanonicalization.mjs";

/** Different drinks read from the pub's own menu. A few prices do not make a page worth finding. */
const MIN_MENU_DRINKS = 5;
const TOWN_RADIUS_KM = 25;
const NEARBY_PUBS = 3;
const UK = { south: -90, north: 90, west: -180, east: 180 };

type Point = { lat: number; lng: number };
type Building = Point & { name: string; address?: string; borough?: string };
type SearchablePub = Omit<SearchPubPage, "nearby"> & Point;

const metresBetween = (a: Point, b: Point) => haversineKm([a.lng, a.lat], [b.lng, b.lat]) * 1000;
const nearby = (a: Point, b: Point) =>
  Math.abs(a.lat - b.lat) < 0.001 && metresBetween(a, b) <= NEAR_NAME_OWNER_RADIUS_M;

function premises<T extends Building>(building: T) {
  return {
    building,
    postcode: extractPostcode(building.address),
    name: normalizeVenueIdentityName(building.name),
    boroughOnly: !!building.address && !/\d/.test(building.address),
  };
}

/**
 * Two records of one pub can stand far apart on the map. The name and postcode join them, or the name and
 * borough where the other record holds no street address.
 */
function samePremises(pub: ReturnType<typeof premises>, other: ReturnType<typeof premises>): boolean {
  if (nearby(pub.building, other.building)) return true;
  const joined = (pub.postcode !== null && pub.postcode === other.postcode)
    || (other.boroughOnly && Boolean(pub.building.borough) && pub.building.borough === other.building.borough);
  return joined && namesLikelySamePub(pub.name, other.name);
}

/** The town the address names before its postcode, or null where that part is a street or is unknown. */
function addressTown(pub: UkBasePub): string | null {
  const parts = pub.address.split(",").map((part) => part.trim());
  const town = mapSearchPostcode(parts.at(-1)) ? parts.at(-2) : undefined;
  if (!town || /\s(?:road|street|lane)$/i.test(town) || /^\d[\d\s-]*[a-z]?$/i.test(parts.at(-3) ?? "")) return null;
  const near = ukPlacesNamed(town).some((place) => metresBetween(pub, place) <= TOWN_RADIUS_KM * 1000);
  return near ? town : null;
}

/** The pub's listed pint, when a menu line gives that price on that day for a named beer in a stated pint. */
function measuredPint(pub: UkBasePub, rows: readonly UkPriceBundleRow[]): SearchPubPage["pint"] {
  if (!pub.listedPint) return undefined;
  const [pence, observedOn] = pub.listedPint;
  const line = rows.find((row) => row.standing === "listed" && !row.menuOnly && row.drinkLabel
    && /^(?:pint|568 ?ml)$/i.test(row.servingSize ?? "") && isBeerPintBundleRow(row)
    && Math.round(row.priceGbp * 100) === pence && londonDayKey(Date.parse(row.observedAt)) === observedOn);
  return line?.drinkLabel ? { priceGbp: pence / 100, pintName: line.drinkLabel, observedOn } : undefined;
}

async function curatedBuildings(): Promise<Building[]> {
  const cities = listEnabledCities().filter(({ id }) => id !== "london");
  const [london, ...indexes] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), ...cities.map(readCityVenueIndex)]);
  return [
    ...london.map(({ name, address, primaryBorough, latitude, longitude }) =>
      ({ name, address, borough: primaryBorough, lat: latitude, lng: longitude })),
    ...indexes.flatMap((index) => {
      if (!index?.size) throw new Error("search pub pages: a city pub index is unavailable");
      return [...index.values()].map(({ venue }) => venue);
    }),
  ];
}

/**
 * The rule. Search may list a national pub page when the pub is open and has no curated page, its address
 * names a town and a postcode, it has a recent listed pint of a stated pint size, and its own menu gives
 * several recent drink prices. `pintPubs` then drops a pub that has a second record.
 */
export function searchablePintPub(pub: UkBasePub, rows: readonly UkPriceBundleRow[], now: number): SearchablePub | null {
  const { id, name, address, lat, lng, kind } = pub;
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const recent = (day: string) => day >= firstDay && day <= today;
  if (!pub.listedPint || !recent(pub.listedPint[1]) || pub.unnamed || pub.curatedVenueId) return null;
  if (!isComparisonPub({ status: "found", canonicalId: id, venue: { id, name, lat, lng, kind, borough: "" } })) return null;
  const town = addressTown(pub);
  // A row under another name can be an earlier pub's menu.
  if (!town || rows.some((row) => row.name && row.name !== name)) return null;
  const pint = measuredPint(pub, rows);
  if (!pint) return null;
  const menu = namedBundleMenuUpdates(rows.filter((row) =>
    row.lane === "site-harvest" && recent(londonDayKey(Date.parse(row.observedAt)))), now);
  if (new Set(menu.map(({ drinkName }) => drinkName.trim().toLowerCase())).size < MIN_MENU_DRINKS) return null;
  const lastModified = newestReadDate(authoritativeBundleRows(rows).map((row) => row.observedAt), now);
  if (!lastModified) return null;
  const borough = londonBoroughAt(lat, lng) ?? undefined;
  return { id, name, address, lat, lng, town, pint, ...(borough ? { borough } : {}), lastModified: lastModified.toISOString() };
}

async function pintPubs(now: number): Promise<SearchablePub[]> {
  const [pubs, bundle, aliases, joined, curated] = await Promise.all([
    ukBasePubsInBounds(UK), ukPriceBundleReader(), loadVenueAliasResolver({ joined: false }), loadVenueAliasResolver(),
    curatedBuildings(),
  ]);
  if (bundle.status !== "ready" || aliases.status !== "ready" || joined.status !== "ready") {
    throw new Error("search pub pages: prices or venue ids are unavailable");
  }
  const found = pubs.flatMap((pub) => {
    if (!pub.listedPint || joined.canonical(pub.id) !== pub.id || aliases.retired(pub.id)) return [];
    return searchablePintPub(pub, bundle.rowsFor(pub.id), now) ?? [];
  });
  const known = curated.map(premises);
  const candidates = found.map(premises);
  return candidates.filter((pub) =>
    !known.some((other) => samePremises(pub, other))
    && !candidates.some((other) => other.building !== pub.building && samePremises(pub, other)),
  ).map(({ building }) => building);
}

/** Each pub's nearest pages, and every page that has this pub as its nearest, so no page is without a link. */
function withNearby(pubs: readonly SearchablePub[]): SearchPubPage[] {
  const nearest = new Map(pubs.map((pub) => [pub.id, pubs
    .filter((other) => other !== pub)
    .map((other) => ({ id: other.id, name: other.name, metres: Math.round(metresBetween(pub, other)) }))
    .sort((a, b) => a.metres - b.metres || a.id.localeCompare(b.id))
    .slice(0, NEARBY_PUBS)]));
  return pubs.map((pub) => {
    const { id, name, address, town, borough, pint, choices, sharedName, lastModified } = pub;
    const own = nearest.get(id)!;
    const back = pubs.flatMap((other) => {
      const first = nearest.get(other.id)![0];
      return first?.id === id && !own.some((shown) => shown.id === other.id)
        ? [{ id: other.id, name: other.name, metres: first.metres }] : [];
    });
    return { id, name, address, town, borough, pint, choices, sharedName, lastModified, nearby: [...own, ...back].sort((a, b) => a.metres - b.metres) };
  });
}

export async function buildSearchPubPages(now = Date.now()): Promise<SearchPubPage[]> {
  const [pints, menus] = await Promise.all([pintPubs(now), searchableLondonMenus()]);
  const byId = new Map(pints.map((pub) => [pub.id, pub]));
  for (const { id, name, address, borough, choices, lat, lng, lastModified } of menus) {
    byId.set(id, {
      ...(byId.get(id) ?? { id, name, address, lat, lng, town: "London" }),
      borough, choices, lastModified: lastModified?.toISOString(),
    });
  }
  // A page with no pint has only its name and borough in its title.
  const titled = Map.groupBy([...byId.values()].filter((pub) => !pub.pint), ({ name, borough }) => `${name}, ${borough}`);
  for (const pubs of titled.values()) if (pubs.length > 1) for (const pub of pubs) pub.sharedName = true;
  return withNearby([...byId.values()].sort((a, b) => a.id.localeCompare(b.id)));
}
