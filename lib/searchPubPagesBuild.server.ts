import "server-only";

import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { listEnabledCities } from "@/lib/cities";
import { isComparisonPub } from "@/lib/comparisonPubs.server";
import { haversineKm } from "@/lib/haversine";
import { londonDayKey } from "@/lib/londonHour";
import { menuBorough } from "@/lib/londonMenuPubs.server";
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

/** Different drinks read from the pub's own menu. A few prices do not make a page worth finding. */
const MIN_MENU_DRINKS = 5;
const TOWN_RADIUS_KM = 25;
const NEARBY_PUBS = 3;
const UK = { south: -90, north: 90, west: -180, east: 180 };

type Point = { lat: number; lng: number };
type SearchablePub = Omit<SearchPubPage, "nearby"> & Point;

const metresBetween = (a: Point, b: Point) => haversineKm([a.lng, a.lat], [b.lng, b.lat]) * 1000;
const samePremises = (a: Point, b: Point) =>
  Math.abs(a.lat - b.lat) < 0.001 && metresBetween(a, b) <= NEAR_NAME_OWNER_RADIUS_M;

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
  const measured = rows.some((row) => row.standing === "listed" && !row.menuOnly && row.drinkLabel
    && /^(?:pint|568 ?ml)$/i.test(row.servingSize ?? "") && isBeerPintBundleRow(row)
    && Math.round(row.priceGbp * 100) === pence && londonDayKey(Date.parse(row.observedAt)) === observedOn);
  return measured ? { priceGbp: pence / 100, observedOn } : undefined;
}

async function curatedPoints(): Promise<Point[]> {
  const cities = listEnabledCities().filter(({ id }) => id !== "london");
  const [london, ...indexes] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), ...cities.map(readCityVenueIndex)]);
  return [
    ...london.map(({ latitude, longitude }) => ({ lat: latitude, lng: longitude })),
    ...indexes.flatMap((index) => {
      if (!index?.size) throw new Error("search pub pages: a city pub index is unavailable");
      return [...index.values()].map(({ venue }) => venue);
    }),
  ];
}

/**
 * The rule. Search may list a national pub page when the pub is open and has no curated page, its address
 * names a town and a postcode, it has a recent listed pint of a stated pint size, and its own menu gives
 * several recent drink prices.
 */
async function pintPubs(now: number): Promise<SearchablePub[]> {
  const [pubs, bundle, aliases, joined, curated] = await Promise.all([
    ukBasePubsInBounds(UK), ukPriceBundleReader(), loadVenueAliasResolver({ joined: false }), loadVenueAliasResolver(),
    curatedPoints(),
  ]);
  if (bundle.status !== "ready" || aliases.status !== "ready" || joined.status !== "ready") {
    throw new Error("search pub pages: prices or venue ids are unavailable");
  }
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const recent = (day: string) => day >= firstDay && day <= today;

  const found = pubs.flatMap((pub): SearchablePub[] => {
    const { id, name, address, lat, lng, kind } = pub;
    if (!pub.listedPint || !recent(pub.listedPint[1]) || pub.unnamed || pub.curatedVenueId) return [];
    if (joined.canonical(id) !== id || aliases.retired(id)) return [];
    if (!isComparisonPub({ status: "found", canonicalId: id, venue: { id, name, lat, lng, kind, borough: "" } })) return [];
    const town = addressTown(pub);
    if (!town) return [];
    const rows = bundle.rowsFor(id);
    // A row under another name can be an earlier pub's menu.
    if (rows.some((row) => row.name && row.name !== name)) return [];
    const pint = measuredPint(pub, rows);
    if (!pint) return [];
    const menu = namedBundleMenuUpdates(rows.filter((row) =>
      row.lane === "site-harvest" && recent(londonDayKey(Date.parse(row.observedAt)))), now);
    if (new Set(menu.map(({ drinkName }) => drinkName.trim().toLowerCase())).size < MIN_MENU_DRINKS) return [];
    const lastModified = newestReadDate(authoritativeBundleRows(rows).map((row) => row.observedAt), now);
    if (!lastModified) return [];
    const borough = menuBorough(lat, lng) ?? undefined;
    return [{ id, name, address, lat, lng, town, pint, ...(borough ? { borough } : {}), lastModified: lastModified.toISOString() }];
  });
  return found.filter((pub) =>
    !curated.some((other) => samePremises(pub, other)) && !found.some((other) => other !== pub && samePremises(pub, other)));
}

/** Each pub's nearest pages, and every page that has this pub as its nearest, so no page is without a link. */
function withNearby(pubs: readonly SearchablePub[]): SearchPubPage[] {
  const nearest = new Map(pubs.map((pub) => [pub.id, pubs
    .filter((other) => other !== pub)
    .map((other) => ({ id: other.id, name: other.name, metres: Math.round(metresBetween(pub, other)) }))
    .sort((a, b) => a.metres - b.metres || a.id.localeCompare(b.id))
    .slice(0, NEARBY_PUBS)]));
  return pubs.map((pub) => {
    const { id, name, address, town, borough, pint, choices, lastModified } = pub;
    const own = nearest.get(id)!;
    const back = pubs.flatMap((other) => {
      const first = nearest.get(other.id)![0];
      return first?.id === id && !own.some((shown) => shown.id === other.id)
        ? [{ id: other.id, name: other.name, metres: first.metres }] : [];
    });
    return { id, name, address, town, borough, pint, choices, lastModified, nearby: [...own, ...back].sort((a, b) => a.metres - b.metres) };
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
  return withNearby([...byId.values()].sort((a, b) => a.id.localeCompare(b.id)));
}
