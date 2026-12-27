import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { beerPagePints, beerPintFor, type BeerPint } from "@/lib/beerPagePints";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { DRINK_BRAND_LANDING_CATALOG, findDrinkBrandLandingBrand, type BeerPricedVenue } from "@/lib/drinkBrandLanding";
import { LISTED_BEER_PRICES_FILE } from "@/lib/listedBeerPricesFile.mjs";
import { loadPintPriceLandingVenues, loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

export type ListedBeerPrice = readonly [venueId: string, priceGbp: number];

type PubPints = readonly [venueId: string, pints: BeerPint[]];

/** Pubs read between pauses, so other requests on this server are not held up. */
const PUBS_PER_TURN = 50;

/** Every London pub's price for each beer we have a page for, from the menu its own page prints. */
export async function readBeerPints(venues: readonly Venue[]): Promise<PubPints[]> {
  const bundle = await ukPriceBundleReader();
  if (bundle.status === "unavailable") throw new Error("beer prices: the price bundle could not be read");
  const pubs: PubPints[] = [];
  for (const [index, venue] of venues.entries()) {
    if (index % PUBS_PER_TURN === 0) await setImmediate();
    if (!isPublicRankablePub(venue)) continue;
    const updates = await curatedVenuePriceUpdatesFor(venue);
    if (!updates) throw new Error("beer prices: the menu updates could not be read");
    const pints = beerPagePints(venue, updates.drink, bundle.rowsFor(venue.id));
    const kept = new Set(DRINK_BRAND_LANDING_CATALOG.flatMap((brand) => beerPintFor(pints, brand) ?? []));
    if (kept.size > 0) pubs.push([venue.id, [...kept]]);
  }
  return pubs;
}

let menus: { source: readonly Venue[]; pubs: Promise<PubPints[]> } | null = null;

/** Read once per price dataset. A failed read is not kept. */
function menuPints(venues: readonly Venue[]): Promise<PubPints[]> {
  if (menus?.source === venues) return menus.pubs;
  const pubs = readBeerPints(venues);
  const entry = { source: venues, pubs };
  menus = entry;
  pubs.catch(() => {
    if (menus === entry) menus = null;
  });
  return pubs;
}

let shipped: Promise<PubPints[] | null> | undefined;

/**
 * The prices the build worked out. Reading every menu took a new server 5 s.
 * A development server reads the menus, so an edited price shows at once.
 */
async function shippedPints(): Promise<PubPints[] | null> {
  if (process.env.NODE_ENV !== "production") return null;
  shipped ??= readFile(join(/* turbopackIgnore: true */ process.cwd(), LISTED_BEER_PRICES_FILE), "utf8")
    .then((text) => JSON.parse(text) as PubPints[])
    .catch(() => null);
  return shipped;
}

/** Every London pub's price for one beer. Null for a beer we do not know. */
export async function listedBeerPints(beerId: string): Promise<ReadonlyArray<readonly [string, BeerPint]> | null> {
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!brand) return null;
  const pubs = await shippedPints() ?? await menuPints(await loadPintPriceLandingVenuesOrThrow());
  return pubs.flatMap(([venueId, pints]) => {
    const pint = beerPintFor(pints, brand);
    return pint ? [[venueId, pint] as const] : [];
  });
}

export async function listedBeerPrices(beerId: string): Promise<ListedBeerPrice[] | null> {
  const pints = await listedBeerPints(beerId);
  return pints?.map(([id, pint]) => [id, pint.priceGbp] as const) ?? null;
}

let priced: { source: readonly Venue[]; venues: Promise<BeerPricedVenue[]> } | null = null;

/** The London pubs with the beer prices their own pages print, for the beer pages. */
export async function loadBeerPricedVenues(): Promise<BeerPricedVenue[]> {
  const source = await loadPintPriceLandingVenues();
  if (priced?.source === source) return priced.venues;
  const venues = (async () => {
    if (source.length === 0) return [];
    const pints = new Map(await shippedPints() ?? await menuPints(source));
    return source.map((venue) => ({ ...venue, beerPints: pints.get(venue.id) ?? [] }));
  })();
  const entry = { source, venues };
  priced = entry;
  venues.catch(() => {
    if (priced === entry) priced = null;
  });
  return venues;
}
