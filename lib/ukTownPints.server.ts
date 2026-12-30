import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { buildCityPintLanding, cityLandingRoute, type CityPintLanding } from "@/lib/cityPintLanding";
import { londonDayKey } from "@/lib/londonHour";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { ukPlaceMapUrl } from "@/lib/ukPlaceSearch";
import type { TownPints } from "@/lib/ukTownPints";
import { readableVenueAddress } from "@/lib/venueDisplay";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type TownPage = {
  town: CityPintLanding;
  mapHref: ReturnType<typeof ukPlaceMapUrl>;
  nearby: TownPints["nearby"];
  directory: { id: string; name: string; address?: string }[];
};

/**
 * The towns scripts/build_uk_town_pints.ts prepared. A production read needs
 * the file of its own revision. Elsewhere a missing file means no town pages.
 */
async function readTowns(): Promise<TownPints[]> {
  const production = process.env.NODE_ENV === "production";
  const file = path.join(process.cwd(), "data", "generated", "uk_town_pints.json");
  const raw = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (production || error.code !== "ENOENT") throw error;
    return null;
  });
  if (raw === null) return [];
  const { revision, towns } = JSON.parse(raw) as { revision: string; towns: TownPints[] };
  if (production && revision !== MAP_DATA_REVISION) throw new Error("town pints: run npm run build:uk-town-pints for this revision");
  return towns;
}

function townPage({ slug, name, lat, lng, nearby, pubs }: TownPints, now: number): TownPage | null {
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const open = pubs.filter(({ id, observedOn }) => observedOn <= today && !isVerifiedClosedVenue(id))
    .map((pub) => ({ ...pub, address: pub.address ? readableVenueAddress(pub.address) : undefined }));
  const town = buildCityPintLanding({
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
      pintRows: [],
    })),
  });
  return town && {
    town,
    mapHref: ukPlaceMapUrl({ name, lat, lng }),
    nearby,
    directory: open.map((pub) => ({ id: pub.id, name: pub.name, address: pub.address })),
  };
}

let held: { day: string; pages: Promise<ReadonlyMap<string, TownPage>> } | null = null;

/** Every UK and Irish town page above the floor today, by its address segment. A failed read throws and is asked again. */
export function loadTownPages(now: number = Date.now()): Promise<ReadonlyMap<string, TownPage>> {
  const day = londonDayKey(now);
  if (held?.day === day) return held.pages;
  const pages = readTowns().then((towns) => {
    const live = new Map(towns.flatMap((town) => {
      const page = townPage(town, now);
      return page ? [[town.slug, page] as const] : [];
    }));
    // A town whose prices aged out since the build has no page to link to.
    const gone = new Set<string>(towns.filter(({ slug }) => !live.has(slug)).map(({ slug }) => cityLandingRoute(slug)));
    for (const page of live.values()) page.nearby = page.nearby.filter(({ href }) => !gone.has(href));
    return live;
  });
  held = { day, pages };
  pages.catch(() => {
    if (held?.pages === pages) held = null;
  });
  return pages;
}
