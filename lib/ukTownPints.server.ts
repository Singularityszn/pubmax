import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { CITIES, type CityId } from "@/lib/cities";
import {
  buildCityPintLanding,
  cityLandingRoute,
  listCityDrinkLandings,
  type CityDrinkLanding,
  type CityPintLanding,
} from "@/lib/cityPintLanding";
import { loadCityDrinkLanding } from "@/lib/cityPintLanding.server";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { londonDayKey } from "@/lib/londonHour";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPriceWindow";
import { ukPlaceMapUrl } from "@/lib/ukPlaceMapArrival";
import type { TownPints } from "@/lib/ukTownPints";
import { readableVenueAddress } from "@/lib/venueDisplay";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type TownPage = {
  town: CityPintLanding;
  drinks: CityDrinkLanding[];
  mapHref: ReturnType<typeof ukPlaceMapUrl>;
  nearby: TownPints["nearby"];
  directory: { id: string; name: string; address?: string }[];
};

/**
 * The towns scripts/build_uk_town_pints.ts prepared. A production read needs
 * the file of its own revision. Elsewhere a missing file means no town pages.
 */
async function readTowns(): Promise<{ towns: TownPints[]; cities: CityId[] }> {
  const production = process.env.NODE_ENV === "production";
  const file = path.join(process.cwd(), "data", "generated", "uk_town_pints.json");
  const raw = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (production || error.code !== "ENOENT") throw error;
    return null;
  });
  if (raw === null) return { towns: [], cities: [] };
  const { revision, towns, cities } = JSON.parse(raw) as { revision: string; towns: TownPints[]; cities: CityId[] };
  if (production && revision !== MAP_DATA_REVISION) throw new Error("town pints: run npm run build:uk-town-pints for this revision");
  return { towns, cities };
}

function townPage({ slug, name, lat, lng, nearby, pubs }: TownPints, now: number): TownPage | null {
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const open = pubs.filter(({ id, observedOn }) => observedOn <= today && !isVerifiedClosedVenue(id))
    .map((pub) => ({ ...pub, address: pub.address ? readableVenueAddress(pub.address) : undefined }));
  const priced = {
    cityId: slug,
    cityName: name,
    pubs: open.filter(({ observedOn }) => observedOn >= firstDay).map((pub) => ({
      venueId: pub.id,
      venueName: pub.name,
      ...(pub.address ? { branchAddress: pub.address } : {}),
      locality: pub.locality ?? name,
      latitude: pub.lat,
      longitude: pub.lng,
      pint: { priceGbp: pub.priceGbp, pintName: pub.drink, observedOn: pub.observedOn },
      beers: pub.beers ?? {},
    })),
  };
  const town = buildCityPintLanding(priced);
  return town && {
    town,
    drinks: listCityDrinkLandings(priced, now, firstDay, "town-drink"),
    mapHref: ukPlaceMapUrl({ name, lat, lng }),
    nearby,
    directory: open.map((pub) => ({ id: pub.id, name: pub.name, address: pub.address })),
  };
}

type CityGuide = { name: string; href: ReturnType<typeof cityLandingRoute> };
type Towns = { pages: ReadonlyMap<string, TownPage>; guideFor: (venueId: string) => CityGuide | null };

async function buildTowns(now: number): Promise<Towns> {
  const { towns, cities } = await readTowns();
  const pages = new Map(towns.flatMap((town) => {
    const page = townPage(town, now);
    return page ? [[town.slug, page] as const] : [];
  }));
  // A town whose prices aged out since the build has no page to link to.
  const gone = new Set<string>(towns.filter(({ slug }) => !pages.has(slug)).map(({ slug }) => cityLandingRoute(slug)));
  for (const page of pages.values()) page.nearby = page.nearby.filter(({ href }) => !gone.has(href));
  const byPub = new Map([...pages.values()].flatMap(({ town, directory }) => {
    const guide = { name: town.areaName, href: cityLandingRoute(town.citySlug) };
    return directory.map(({ id }) => [id, guide] as const);
  }));
  return {
    pages,
    guideFor: (venueId) => {
      const city = cityIdFromVenueId(venueId);
      if (!city) return byPub.get(venueId) ?? null;
      return cities.includes(city) ? { name: CITIES[city].displayName, href: cityLandingRoute(city) } : null;
    },
  };
}

let held: { day: string; towns: Promise<Towns> } | null = null;

function loadTowns(now: number): Promise<Towns> {
  const day = londonDayKey(now);
  if (held?.day === day) return held.towns;
  const towns = buildTowns(now);
  held = { day, towns };
  towns.catch(() => {
    if (held?.towns === towns) held = null;
  });
  return towns;
}

/** Every UK and Irish town page above the floor today, by its address segment. A failed read throws and is asked again. */
export async function loadTownPages(now: number = Date.now()): Promise<ReadonlyMap<string, TownPage>> {
  return (await loadTowns(now)).pages;
}

/** One beer's page in a UK or Irish town or a map city, or null where neither publishes it. */
export async function loadPlaceDrinkLanding(place: string, brandSlug: string): Promise<CityDrinkLanding | null> {
  const town = (await loadTownPages()).get(place);
  return town ? town.drinks.find((page) => page.brandSlug === brandSlug) ?? null : loadCityDrinkLanding(place, brandSlug);
}

/** The /places guide that lists this pub, or null where no guide does. */
export async function cityGuideForPub(venueId: string): Promise<CityGuide | null> {
  return (await loadTowns(Date.now())).guideFor(venueId);
}
