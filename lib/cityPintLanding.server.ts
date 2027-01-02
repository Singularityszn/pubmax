import "server-only";

import type { CityId } from "@/lib/cities";
import {
  buildCityPintLanding,
  cityDrinkLandingRoute,
  cityLandingRoute,
  cityLandingTitle,
  listCityDrinkLandings,
  pubBeerPrices,
  type CityDrinkLanding,
  type CityPintLanding,
  type CityPricedPubs,
} from "@/lib/cityPintLanding";
import { londonDayKey } from "@/lib/londonHour";
import { pricedLandingJsonLd, type PricedLandingJsonLd } from "@/lib/pricedLanding";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPriceWindow";
import { readRegionalPubs, type RegionalPubs } from "@/lib/regionalPubPints.server";
import { venueDetailAddress } from "@/lib/venueDetailIndex";
import { readableVenueAddress } from "@/lib/venueDisplay";

type CityPages = {
  city: CityPintLanding;
  drinks: CityDrinkLanding[];
  directory: { id: string; name: string; address?: string }[];
};

// The address the pub's own page prints. The slim pin's address is a lower-case
// search string, so it is never printed here.
async function cityPricedPubs({ city, displayName, pubs }: RegionalPubs, now: number): Promise<CityPricedPubs> {
  return {
    cityId: city,
    cityName: displayName,
    pubs: await Promise.all(pubs.map(async ({ pint, venue, pintRows }) => {
      const recorded = (await venueDetailAddress(pint.id))?.trim();
      const branchAddress = recorded ? readableVenueAddress(recorded) : undefined;
      return {
        venueId: pint.id,
        venueName: pint.name,
        ...(branchAddress ? { branchAddress } : {}),
        locality: venue.primaryBorough?.trim() || venue.locality?.trim() || displayName,
        latitude: venue.latitude,
        longitude: venue.longitude,
        pint: { priceGbp: pint.priceGbp, pintName: pint.pintName, observedOn: pint.observedOn },
        beers: pubBeerPrices(pintRows, now),
      };
    })),
  };
}

// Every city page is built in one pass over the regional pubs and held for the
// London day, so prerendering the city and beer pages reads the bundle once.
// A read that could not run throws and is never held: an ISR render then keeps
// the last good page instead of caching a 404.
let held: { day: string; pages: Promise<ReadonlyMap<CityId, CityPages>> } | null = null;

async function buildCityPages(now: number): Promise<ReadonlyMap<CityId, CityPages>> {
  const regions = await readRegionalPubs({ now });
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  if (!regions) throw new Error("city pint pages: regional pub data unavailable");
  const pages = new Map<CityId, CityPages>();
  for (const region of regions) {
    // Keep older venue pages reachable by name, outside the price comparison.
    const all = await cityPricedPubs(region, now);
    const pubs = { ...all, pubs: all.pubs.filter(({ pint }) => pint.observedOn >= firstDay) };
    const city = buildCityPintLanding(pubs);
    if (city) pages.set(region.city, {
      city,
      drinks: listCityDrinkLandings(pubs, now, firstDay),
      directory: all.pubs.map(({ venueId, venueName, branchAddress }) => ({
        id: venueId, name: venueName, address: branchAddress,
      })),
    });
  }
  return pages;
}

export function loadCityPages(now: number = Date.now()): Promise<ReadonlyMap<CityId, CityPages>> {
  const day = londonDayKey(now);
  if (held?.day === day) return held.pages;
  const pages = buildCityPages(now);
  held = { day, pages };
  pages.catch(() => {
    if (held?.pages === pages) held = null;
  });
  return pages;
}

export async function loadCityPintLanding(cityId: string): Promise<CityPages | null> {
  return (await loadCityPages()).get(cityId as CityId) ?? null;
}

export async function loadCityDrinkLanding(cityId: string, brandSlug: string): Promise<CityDrinkLanding | null> {
  return (await loadCityPintLanding(cityId))?.drinks.find((page) => page.brandSlug === brandSlug) ?? null;
}

export function cityPintJsonLd(
  landing: CityPintLanding | CityDrinkLanding,
  faq: ReadonlyArray<{ question: string; answer: string }>,
): PricedLandingJsonLd {
  const cityPath = cityLandingRoute(landing.citySlug);
  const drink = "brandSlug" in landing ? landing : null;
  return pricedLandingJsonLd({
    breadcrumb: [
      { name: "Places", path: "/places" },
      { name: landing.areaName, path: cityPath },
      ...(drink ? [{ name: drink.brandLabel, path: cityDrinkLandingRoute(drink) }] : []),
    ],
    listName: cityLandingTitle(landing),
    rows: landing.rows,
    faq,
  });
}
