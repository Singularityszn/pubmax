import "server-only";

import { listedBeerPintRow } from "@/lib/beerPintServing";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { haystackMatchesBrand } from "@/lib/drinkBrands";
import type { Drink } from "@/lib/drinks";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMenuForInspector } from "@/lib/venueMenu";
import type { Venue } from "@/lib/venues";

export type ListedBeerPrice = readonly [venueId: string, priceGbp: number];

type PubPints = { venueId: string; pints: Drink[] };

let menus: { source: Venue[]; pubs: Promise<PubPints[]> } | null = null;

async function readMenus(venues: Venue[]): Promise<PubPints[]> {
  const pubs: PubPints[] = [];
  for (const venue of venues) {
    if (!isPublicRankablePub(venue)) continue;
    const updates = await curatedVenuePriceUpdatesFor(venue);
    if (!updates) throw new Error("beer prices: the menu updates could not be read");
    const pints = venueMenuForInspector(venue, updates.drink).filter((drink) => drink.priceGbp > 0 &&
      listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name }));
    if (pints.length > 0) pubs.push({ venueId: venue.id, pints });
  }
  return pubs;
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

/** Every London pub's price for one beer, from the menu its own page prints. Null for a beer we do not know. */
export async function listedBeerPrices(beerId: string): Promise<ListedBeerPrice[] | null> {
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!brand) return null;
  return (await pubPints(await loadPintPriceLandingVenuesOrThrow())).flatMap(({ venueId, pints }) => {
    const row = cheapestDrinkOfNewestReading(
      pints.filter((drink) => haystackMatchesBrand(drink.name, brand)),
      (drink) => drink.name.toLowerCase(),
      (drink) => ({ observedAt: drink.provenance.observedAt, priceGbp: drink.priceGbp }),
    );
    return row ? [[venueId, row.priceGbp] as const] : [];
  });
}
