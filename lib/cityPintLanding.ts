// The UK city pages: /places/{city}, the cheapest listed pints in one city
// outside London, and /places/{city}/drink/{brand}, one beer there. Pure: the
// loader in cityPintLanding.server.ts reads the regional pubs, and every row
// here comes from a pub's own listed price. A city page ranks each pub's
// published pint, the same figure /llms-full.txt and the pub page print. A beer
// page ranks only listed rows at a pint serving that name the beer, so a half,
// a bottle or an add-on never supplies its price.

import type { Route } from "next";

import { newestRead } from "@/lib/answerFirst";
import { beerPintServing } from "@/lib/beerPintServing";
import { DRINK_BRAND_LANDING_CATALOG } from "@/lib/drinkBrandLanding";
import { haystackMatchesBrand, type DrinkBrand } from "@/lib/drinkBrands";
import { oldestPintRead } from "@/lib/drinks";
import { londonDayKey } from "@/lib/londonHour";
import { averagePriceGbp } from "@/lib/pintSavings";
import {
  publishablePricedRows,
  type PricedLandingCandidate,
  type PricedLandingFamily,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { BUNDLE_DEFAULT_CATEGORY, bundlePricesForCategory, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { median } from "@/lib/zones";

/** One pub's price for one beer. */
type BeerPrice = { pintName: string; priceGbp: number; observedAt: string };

/** Beer prices by catalogue beer id. */
export type BeerPrices = Readonly<Record<string, BeerPrice>>;

/** One priced pub in a city, as the loader hands it over. */
type CityPricedPub = {
  venueId: string;
  venueName: string;
  branchAddress?: string;
  /** The town or district the pub's record names, such as "Headingley". */
  locality: string;
  latitude: number;
  longitude: number;
  /** The pub's published pint. */
  pint: { priceGbp: number; pintName: string | null; observedOn: string };
  /** Its price for each beer it lists at a pint serving. */
  beers: BeerPrices;
};

/** A map city, or a UK town outside every map city (lib/ukTownPints.ts). `cityId` is its /places address segment. */
export type CityPricedPubs = { cityId: string; cityName: string; pubs: readonly CityPricedPub[] };

export type CityPintLanding = {
  citySlug: string;
  areaName: string;
  /** The region holds the towns around the city, so the answer says "in and around". */
  placePhrase: string;
  collectedAt: string | null;
  /** The newest listed price among every priced pub, printed or not. */
  newestAt: string | null;
  totalPricedVenues: number;
  medianGbp: number | null;
  /** The mean of each priced pub's cheapest listed pint, every pub counted once. */
  averageGbp: number | null;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

export type CityDrinkLanding = CityPintLanding & { brandSlug: string; brandLabel: string };

function baseCandidate(pub: CityPricedPub): Omit<PricedLandingCandidate, "pintName" | "priceGbp" | "observedAt"> {
  return {
    venueId: pub.venueId,
    venueName: pub.venueName,
    ...(pub.branchAddress ? { branchAddress: pub.branchAddress } : {}),
    borough: pub.locality,
    publisher: null,
    latitude: pub.latitude,
    longitude: pub.longitude,
  };
}

function landing(
  family: PricedLandingFamily,
  city: CityPricedPubs,
  candidates: readonly PricedLandingCandidate[],
): CityPintLanding | null {
  const published = publishablePricedRows(family, candidates);
  if (!published) return null;
  const prices = published.ranked.map((row) => row.priceGbp);
  return {
    citySlug: city.cityId,
    areaName: city.cityName,
    placePhrase: `in and around ${city.cityName}`,
    collectedAt: oldestPintRead(published.rows.map((row) => row.observedAt)),
    newestAt: newestRead(published.ranked.map((row) => row.observedAt)),
    totalPricedVenues: published.totalPricedVenues,
    medianGbp: median(prices),
    averageGbp: averagePriceGbp(prices),
    rows: published.rows,
  };
}

/** The city page, or null when the city has too few priced pubs. */
export function buildCityPintLanding(city: CityPricedPubs): CityPintLanding | null {
  return landing("city", city, city.pubs.map((pub) => ({
    ...baseCandidate(pub),
    pintName: pub.pint.pintName ?? "",
    priceGbp: pub.pint.priceGbp,
    observedAt: pub.pint.observedOn,
  })));
}

/** One pub's cheapest pint of each beer at that beer's newest reading, from listed rows that name their drink. */
export function pubBeerPrices(pintRows: readonly UkPriceBundleRow[], now: number): BeerPrices {
  return Object.fromEntries(DRINK_BRAND_LANDING_CATALOG.flatMap((brand) => {
    const matching = pintRows.filter((row) => row.drinkLabel && haystackMatchesBrand(row.drinkLabel, brand));
    if (matching.length === 0) return [];
    const { listed } = bundlePricesForCategory(matching, BUNDLE_DEFAULT_CATEGORY, now);
    if (!listed?.drinkLabel || !beerPintServing(BUNDLE_DEFAULT_CATEGORY, listed.servingSize, listed.drinkLabel)) return [];
    return [[brand.id, { pintName: listed.drinkLabel, priceGbp: listed.priceGbp, observedAt: listed.observedAt }] as const];
  }));
}

function drinkLanding(
  family: PricedLandingFamily, city: CityPricedPubs, brand: DrinkBrand, now: number, firstDay: string | null,
): CityDrinkLanding | null {
  const candidates = city.pubs.flatMap((pub) => {
    const price = pub.beers[brand.id];
    const read = price ? Date.parse(price.observedAt) : NaN;
    if (!price || !Number.isFinite(read) || londonDayKey(read) > londonDayKey(now)) return [];
    if (firstDay && londonDayKey(read) < firstDay) return [];
    return [{ ...baseCandidate(pub), ...price }];
  });
  const page = landing(family, city, candidates);
  return page ? { ...page, brandSlug: brand.id, brandLabel: brand.label } : null;
}

/** Every beer page that publishes in one city, in catalogue order. A beer row read before `firstDay` is left out. */
export function listCityDrinkLandings(
  city: CityPricedPubs,
  now: number = Date.now(),
  firstDay: string | null = null,
  family: Extract<PricedLandingFamily, "city-drink" | "town-drink"> = "city-drink",
): CityDrinkLanding[] {
  return DRINK_BRAND_LANDING_CATALOG.flatMap((brand) => {
    const page = drinkLanding(family, city, brand, now, firstDay);
    return page ? [page] : [];
  });
}

export function cityLandingRoute(cityId: string): Route {
  return `/places/${encodeURIComponent(cityId)}` as Route;
}

export function cityDrinkLandingRoute(landing: Pick<CityDrinkLanding, "citySlug" | "brandSlug">): Route {
  return `${cityLandingRoute(landing.citySlug)}/drink/${encodeURIComponent(landing.brandSlug)}` as Route;
}

export function cityLandingTitle(landing: Pick<CityPintLanding, "areaName"> & { brandLabel?: string }): string {
  return landing.brandLabel
    ? `Cheapest ${landing.brandLabel} pints in ${landing.areaName}`
    : `Cheapest pints in ${landing.areaName}`;
}
