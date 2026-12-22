import "server-only";

// The build half of the UK town pages. It reads the national price bundle and
// the mapped pubs' addresses, which no request may open, and
// scripts/build_uk_town_pints.ts keeps the small result.

import { promises as fs } from "node:fs";
import path from "node:path";

import { bundleHuntPints, type HuntPlaceResolver } from "@/lib/cheapestHunt";
import { CITIES, enabledCityContainingPoint, parseCityId } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { ukBaseIdFor } from "@/lib/ukBasePubs";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { UK_OSM_PUBS_FILE } from "@/lib/ukOsmPubsFile.mjs";
import { UK_PLACE_INDEX_FILE } from "@/lib/ukPlaceIndexFile.mjs";
import { parseUkPlaceIndex } from "@/lib/ukPlaceSearch";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import {
  groupTownPints,
  nearbyTownLinks,
  TOWN_PAGE_LIMIT,
  townSlug,
  type TownPint,
  type TownPints,
} from "@/lib/ukTownPints";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type OsmPub = { osmId: string; lat: number; lng: number; locality: string | null; postcode: string | null };

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(path.join(/* turbopackIgnore: true */ process.cwd(), file), "utf8"));
}

/** OSM "node/123" as the national pub id. */
function venueIdForOsm(osmId: string): string {
  const [type = "", ref = ""] = osmId.split("/");
  return ukBaseIdFor(`${type[0]}${ref}`);
}

/** Listed pints that state a pint, at open pubs outside every map city, under the "cheapest" rules. */
async function nationalPints(records: ReadonlyMap<string, OsmPub>) {
  const [bundle, catalog] = [await ukPriceBundleRowsByVenue(), getUkNationalPubCatalog()];
  if (bundle.status === "unavailable" || catalog.status !== "ready") throw new Error("town pints: a price read is unavailable");
  const pubs = new Map(catalog.pubs.map((pub) => [pub.id, pub]));
  const placeOf: HuntPlaceResolver = (id) => {
    const pub = isNationalBaseVenueId(id) ? pubs.get(id) : undefined;
    if (!pub || enabledCityContainingPoint(pub.lat, pub.lng)) return null;
    return { cityId: null, placeName: "", pubName: pub.name, address: pub.address, point: { lat: pub.lat, lng: pub.lng } };
  };
  return bundleHuntPints(bundle.byVenue, placeOf).flatMap((pint): (TownPint & { postcode: string | null })[] => {
    const pub = pubs.get(pint.venueId);
    // The hunt reads an unstated serving as a pint. These pages ask the source row to say it.
    const statesPint = bundle.byVenue.get(pint.venueId)?.some((row) =>
      row.priceGbp === pint.priceGbp && row.sourceUrl === pint.publisher.url && (row.drinkLabel?.trim() || null) === pint.drinkLabel &&
      (isPintServingField(row.servingSize) || isPintServingField(row.drinkLabel)));
    if (!pub || !statesPint) return [];
    const record = records.get(pub.id);
    return [{
      id: pub.id, name: pub.name, address: pub.address, locality: record?.locality?.trim() || null, postcode: record?.postcode ?? null,
      lat: pub.lat, lng: pub.lng, priceGbp: pint.priceGbp, drink: pint.drinkLabel ?? null, observedOn: pint.observedOn,
    }];
  });
}

export async function buildUkTownPints(now = Date.now()): Promise<{ towns: TownPints[]; passing: number }> {
  const [placeFile, osmFile, cityPages] = await Promise.all([
    readJson(UK_PLACE_INDEX_FILE), readJson(UK_OSM_PUBS_FILE) as Promise<{ pubs: OsmPub[] }>, loadCityPages(now),
  ]);
  const pints = await nationalPints(new Map(osmFile.pubs.map((pub) => [venueIdForOsm(pub.osmId), pub])));
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const passing = groupTownPints(parseUkPlaceIndex(placeFile), osmFile.pubs, pints)
    // The map answers a point inside a map city as that city.
    .filter(({ town }) => !enabledCityContainingPoint(town.lat, town.lng))
    .map((group) => ({
      ...group,
      current: group.pubs.filter(({ id, observedOn }) => observedOn >= firstDay && !isVerifiedClosedVenue(id)).length,
    }))
    .filter(({ current }) => current >= PRICED_LANDING_PUBLICATION_FLOORS.city)
    .sort((a, b) => b.current - a.current || a.town.name.localeCompare(b.town.name, "en-GB"));

  const slugs = new Set<string>();
  const published = passing.slice(0, TOWN_PAGE_LIMIT).map(({ town, pubs }) => {
    const slug = townSlug(town, slugs);
    if (slugs.has(slug) || parseCityId(slug)) throw new Error(`town pints: two places share /places/${slug}`);
    slugs.add(slug);
    pubs.sort((a, b) => a.priceGbp - b.priceGbp || a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id));
    return { slug, name: town.name, lat: town.lat, lng: town.lng, pubs };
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
    passing: passing.length,
  };
}
