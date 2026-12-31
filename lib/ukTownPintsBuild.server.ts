import "server-only";

// The build half of the UK and Irish town pages. It reads both price bundles and
// the mapped pubs' addresses, which no request may open, and
// scripts/build_uk_town_pints.ts keeps the small result.

import { promises as fs } from "node:fs";
import path from "node:path";

import { bundleHuntPints, huntPriceIsCorroborated, type HuntPlaceResolver } from "@/lib/cheapestHunt";
import { CITIES, enabledCityContainingPoint, parseCityId, type CityId } from "@/lib/cities";
import { IE_BASE_ID_PREFIX, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { pubBeerPrices } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { runtimePintBundleRows } from "@/lib/runtimeBundlePrices";
import { ukBaseIdFor } from "@/lib/ukBasePubs";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { UK_OSM_PUBS_FILE } from "@/lib/ukOsmPubsFile.mjs";
import { UK_PLACE_INDEX_FILE } from "@/lib/ukPlaceIndexFile.mjs";
import { parseUkPlaceIndex } from "@/lib/ukPlaceSearch";
import { authoritativeBundleRows, BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import {
  groupTownPints,
  IRISH_PLACE_CONTEXT,
  nearbyTownLinks,
  TOWN_PAGE_LIMIT,
  townSlug,
  type TownPint,
  type TownPints,
} from "@/lib/ukTownPints";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const IE_OSM_PUBS_FILE = "data/osm/ie/ie_osm_pubs.json";

export type OsmPub = { osmId: string; lat: number; lng: number; locality: string | null; postcode: string | null };

export async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(path.join(/* turbopackIgnore: true */ process.cwd(), file), "utf8"));
}

/** OSM "node/123" as the national pub id. */
export function venueIdForOsm(osmId: string, irish: boolean): string {
  const [type = "", ref = ""] = osmId.split("/");
  const compact = `${type[0]}${ref}`;
  return irish ? `${IE_BASE_ID_PREFIX}${compact}` : ukBaseIdFor(compact);
}

/** Listed pints that state a pint, at open pubs outside every map city, under the "cheapest" rules. */
async function nationalPints(records: ReadonlyMap<string, OsmPub>, now: number) {
  const [bundle, irish, catalog] = [await ukPriceBundleRowsByVenue(), await iePriceBundleReader(), getUkNationalPubCatalog()];
  if (bundle.status === "unavailable" || irish.status !== "ready" || catalog.status !== "ready") throw new Error("town pints: a price read is unavailable");
  const pubs = new Map(catalog.pubs.map((pub) => [pub.id, pub]));
  const byVenue = new Map<string, readonly UkPriceBundleRow[]>(bundle.byVenue);
  for (const id of pubs.keys()) {
    // An assumed pint is one the menu never stated. These pages leave it out.
    const rows = id.startsWith(IE_BASE_ID_PREFIX) ? irish.rowsFor(id).filter((row) => !row.assumedPint) : [];
    if (rows.length > 0) byVenue.set(id, rows);
  }
  const placeOf: HuntPlaceResolver = (id) => {
    const pub = isNationalBaseVenueId(id) ? pubs.get(id) : undefined;
    if (!pub || enabledCityContainingPoint(pub.lat, pub.lng)) return null;
    return { cityId: null, placeName: "", pubName: pub.name, address: pub.address, point: { lat: pub.lat, lng: pub.lng } };
  };
  return bundleHuntPints(byVenue, placeOf).flatMap((pint): (TownPint & { postcode: string | null })[] => {
    const pub = pubs.get(pint.venueId);
    // The hunt reads an unstated serving as a pint. These pages ask the source row to say it.
    const statesPint = byVenue.get(pint.venueId)?.some((row) =>
      row.priceGbp === pint.priceGbp && row.sourceUrl === pint.publisher.url && (row.drinkLabel?.trim() || null) === pint.drinkLabel &&
      (isPintServingField(row.servingSize) || isPintServingField(row.drinkLabel)));
    if (!pub || !statesPint) return [];
    const record = records.get(pub.id);
    const stated = runtimePintBundleRows(authoritativeBundleRows(byVenue.get(pub.id) ?? [])).filter((row) =>
      row.category === BUNDLE_DEFAULT_CATEGORY && row.standing === "listed" &&
      (isPintServingField(row.servingSize) || isPintServingField(row.drinkLabel)) &&
      huntPriceIsCorroborated({ lane: "uk-bundle", sourceUrl: row.sourceUrl, pub: { name: pub.name, placeName: "", address: pub.address } }));
    return [{
      id: pub.id, name: pub.name, address: pub.address, locality: record?.locality?.trim() || null, postcode: record?.postcode ?? null,
      lat: pub.lat, lng: pub.lng, priceGbp: pint.priceGbp, drink: pint.drinkLabel ?? null, observedOn: pint.observedOn,
      beers: pubBeerPrices(stated, now),
    }];
  });
}

/** Keeps the beers enough of these pubs list to fill a page. */
function withPageBeers(pubs: readonly TownPint[]): TownPint[] {
  const counts = new Map<string, number>();
  for (const beer of pubs.flatMap(({ beers }) => Object.keys(beers ?? {}))) counts.set(beer, (counts.get(beer) ?? 0) + 1);
  return pubs.map(({ beers, ...pub }) => {
    const kept = Object.entries(beers ?? {}).filter(([beer]) => counts.get(beer)! >= PRICED_LANDING_PUBLICATION_FLOORS["town-drink"]);
    return kept.length > 0 ? { ...pub, beers: Object.fromEntries(kept) } : pub;
  });
}

export async function buildUkTownPints(now = Date.now()): Promise<{ towns: TownPints[]; cities: CityId[]; passing: number }> {
  const [placeFile, osmFile, irishOsmFile, cityPages] = await Promise.all([
    readJson(UK_PLACE_INDEX_FILE), readJson(UK_OSM_PUBS_FILE) as Promise<{ pubs: OsmPub[] }>,
    readJson(IE_OSM_PUBS_FILE) as Promise<{ pubs: OsmPub[] }>, loadCityPages(now),
  ]);
  const pints = await nationalPints(new Map([
    ...osmFile.pubs.map((pub) => [venueIdForOsm(pub.osmId, false), pub] as const),
    ...irishOsmFile.pubs.map((pub) => [venueIdForOsm(pub.osmId, true), pub] as const),
  ]), now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const passing = groupTownPints(parseUkPlaceIndex(placeFile), [...osmFile.pubs, ...irishOsmFile.pubs], pints)
    // The map answers a point inside a map city as that city.
    .filter(({ town }) => !enabledCityContainingPoint(town.lat, town.lng))
    .map((group) => ({
      ...group,
      current: group.pubs.filter(({ id, observedOn }) => observedOn >= firstDay && !isVerifiedClosedVenue(id)).length,
    }))
    .filter(({ current }) => current >= PRICED_LANDING_PUBLICATION_FLOORS.city)
    .sort((a, b) => b.current - a.current || a.town.name.localeCompare(b.town.name, "en-GB"));

  const slugs = new Set<string>();
  // The limit holds the UK towns. Every Irish town above the floor gets its page.
  const irishTowns = passing.filter(({ town }) => town.context === IRISH_PLACE_CONTEXT);
  const ukTowns = passing.filter(({ town }) => town.context !== IRISH_PLACE_CONTEXT);
  const published = [...ukTowns.slice(0, TOWN_PAGE_LIMIT), ...irishTowns].map(({ town, pubs }) => {
    const slug = townSlug(town, slugs);
    if (slugs.has(slug) || parseCityId(slug)) throw new Error(`town pints: two places share /places/${slug}`);
    slugs.add(slug);
    pubs.sort((a, b) => a.priceGbp - b.priceGbp || a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id));
    return { slug, name: town.name, lat: town.lat, lng: town.lng, pubs: withPageBeers(pubs) };
  });
  const guides = [
    ...published,
    ...[...cityPages.keys()].map((id) => {
      const { displayName, mapView: { center: [lng, lat] } } = CITIES[id];
      return { slug: id as string, name: displayName, lat, lng };
    }),
  ];
  return {
    towns: published.map((town) => ({ ...town, nearby: nearbyTownLinks(town, guides) })),
    cities: [...cityPages.keys()],
    passing: passing.length,
  };
}
