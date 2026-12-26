import { isBeerPintBundleRow, listedBeerPintRow } from "@/lib/beerPintServing";
import { beerForPrice } from "@/lib/beers";
import type { DrinkBrand } from "@/lib/drinkBrands";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import type { Drink } from "@/lib/drinks";
import { headlineDrink } from "@/lib/headlineDrink";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueMenuForInspector, type VenueMenuVenue } from "@/lib/venueMenu";

/** One pint of beer a pub's own page prints. */
export type BeerPint = {
  name: string;
  priceGbp: number;
  observedAt: string | null;
  publisher: { label: string; url: string } | null;
};

/**
 * Every pint of beer a pub's own page prints: its menu, and the listed drink prices beside it.
 * A price whose menu states no size (`menuOnly`) stays on the pub's page and prices no comparison.
 */
export function beerPagePints(
  venue: VenueMenuVenue,
  updates: DrinkPriceUpdate[] = [],
  listedRows: readonly UkPriceBundleRow[] = [],
): BeerPint[] {
  const menu = beerMenuPints(venueMenuForInspector(venue, updates));
  const listed = listedMenuPints(listedRows);
  return [...menu, ...listed];
}

export function beerMenuPints(drinks: readonly Drink[]): BeerPint[] {
  return drinks
    .filter((drink) => drink.priceGbp > 0 && !drink.provenance.menuOnly && !namesZeroBeer(drink.name) &&
      listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name }))
    .map(({ name, priceGbp, provenance }) => ({
      name,
      priceGbp,
      observedAt: provenance.observedAt || null,
      publisher: provenance.sourceUrl ? { label: provenance.source, url: provenance.sourceUrl } : null,
    }));
}

function listedMenuPints(listedRows: readonly UkPriceBundleRow[]) {
  return withoutEarlierMenuCopies(listedRows.filter(isListedMenuRow)).flatMap((row) => {
    const name = headlineDrink(row.drinkLabel);
    return name && !row.menuOnly && !namesZeroBeer(name) && isBeerPintBundleRow(row) && listedBeerPintRow(row)
      ? [{
          name,
          priceGbp: row.priceGbp,
          observedAt: row.observedAt || null,
          publisher: row.publisher && row.sourceUrl ? { label: row.publisher, url: row.sourceUrl } : null,
        }]
      : [];
  });
}

/** The one price a pub has for a beer: its newest reading, then the cheapest pour of that beer in it. */
export function beerPintFor(pints: readonly BeerPint[], brand: DrinkBrand): BeerPint | null {
  return cheapestDrinkOfNewestReading(
    pints.filter((pint) => beerForPrice(pint.name)?.id === brand.id),
    (pint) => pint.name.toLowerCase(),
    (pint) => pint,
  ) ?? null;
}
