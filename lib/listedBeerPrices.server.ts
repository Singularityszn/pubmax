import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { listedBeerPintRow } from "@/lib/beerPintServing";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { haystackMatchesBrand } from "@/lib/drinkBrands";
import type { Drink } from "@/lib/drinks";
import { LISTED_BEER_PRICES_FILE } from "@/lib/listedBeerPricesFile.mjs";
import { listedMenuPint } from "@/lib/listedMenuPint";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMenuForInspector } from "@/lib/venueMenu";
import type { Venue } from "@/lib/venues";

export type ListedBeerPrice = readonly [venueId: string, priceGbp: number];

type Pint = { name: string; priceGbp: number; observedAt: string | null };
type PubPints = { venueId: string; pints: Pint[] };

/** Pubs read between pauses, so other requests on this server are not held up. */
const PUBS_PER_TURN = 50;

let menus: { source: Venue[]; pubs: Promise<PubPints[]> } | null = null;

async function readMenus(venues: Venue[]): Promise<PubPints[]> {
  const bundle = await ukPriceBundleReader();
  if (bundle.status === "unavailable") throw new Error("beer prices: the price bundle could not be read");
  const pubs: PubPints[] = [];
  for (const [index, venue] of venues.entries()) {
    if (index % PUBS_PER_TURN === 0) await setImmediate();
    if (!isPublicRankablePub(venue)) continue;
    const updates = await curatedVenuePriceUpdatesFor(venue);
    if (!updates) throw new Error("beer prices: the menu updates could not be read");
    const menu = venueMenuForInspector(venue, updates.drink);
    const pints = menu.length > 0 ? menuPints(menu) : listedPints(bundle.rowsFor(venue.id));
    if (pints.length > 0) pubs.push({ venueId: venue.id, pints });
  }
  return pubs;
}

function menuPints(menu: Drink[]): Pint[] {
  return menu
    .filter((drink) => drink.priceGbp > 0 &&
      listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name }))
    .map((drink) => ({ name: drink.name, priceGbp: drink.priceGbp, observedAt: drink.provenance.observedAt ?? null }));
}

/** The one pint a pub page prints when it holds no menu. */
function listedPints(rows: UkPriceBundleRow[]): Pint[] {
  const pint = listedMenuPint(runtimeBundlePricesForCategory(rows, BUNDLE_DEFAULT_CATEGORY).listed);
  return pint ? [{ name: pint.drinkLabel, priceGbp: pint.priceGbp, observedAt: null }] : [];
}

/** Every pub's pints, read once per price dataset. A failed read is not kept. */
function pubPints(venues: Venue[]): Promise<PubPints[]> {
  if (menus?.source === venues) return menus.pubs;
  const pubs = readMenus(venues);
  const entry = { source: venues, pubs };
  menus = entry;
  pubs.catch(() => {
    if (menus === entry) menus = null;
  });
  return pubs;
}

let shipped: Promise<Record<string, ListedBeerPrice[]> | null> | undefined;

/**
 * The answers the build worked out. Reading every menu took a new server 5 s.
 * A development server reads the menus, so an edited price shows at once.
 */
export async function shippedBeerPrices(beerId: string): Promise<ListedBeerPrice[] | null> {
  if (process.env.NODE_ENV === "production") {
    shipped ??= readFile(join(/* turbopackIgnore: true */ process.cwd(), LISTED_BEER_PRICES_FILE), "utf8")
      .then((text) => JSON.parse(text) as Record<string, ListedBeerPrice[]>)
      .catch(() => null);
    const prices = (await shipped)?.[beerId];
    if (prices) return prices;
  }
  return listedBeerPrices(beerId);
}

/** Every London pub's price for one beer, from the menu its own page prints. Null for a beer we do not know. */
export async function listedBeerPrices(beerId: string): Promise<ListedBeerPrice[] | null> {
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!brand) return null;
  return (await pubPints(await loadPintPriceLandingVenuesOrThrow())).flatMap(({ venueId, pints }) => {
    const row = cheapestDrinkOfNewestReading(
      pints.filter((pint) => haystackMatchesBrand(pint.name, brand)),
      (pint) => pint.name.toLowerCase(),
      (pint) => pint,
    );
    return row ? [[venueId, row.priceGbp] as const] : [];
  });
}
