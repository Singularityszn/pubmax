import "server-only";

import { beerMenuPints, beerPintFor } from "@/lib/beerPagePints";
import { findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { localBeerBounds, localBeerCell } from "@/lib/localBeerCell";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

export async function localBeerPints(beerId: string, cell: string) {
  const bounds = localBeerBounds(cell);
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!bounds || !brand) return null;
  const pubs = (await ukBasePubsInBounds(bounds)).filter((pub) =>
    !pub.unnamed && isPublicRankablePub(pub) && localBeerCell(pub) === cell);
  const [irish, uk] = await Promise.all([
    pubs.some((pub) => pub.currency === "EUR") ? iePriceBundleReader() : null,
    pubs.some((pub) => pub.currency !== "EUR") ? ukPriceBundleReader() : null,
  ]);
  if (irish?.status === "unavailable" || uk?.status === "unavailable") throw new Error("Pub menus unavailable");

  const prices: [pubId: string, minorUnits: number][] = [];
  for (const pub of pubs) {
    const source = pub.currency === "EUR" ? irish : uk;
    if (!source) continue;
    const rows = ukBasePriceRows({ ...pub, sourceName: pub.sourceName ?? pub.name }, source.rowsFor);
    if (!rows.length) continue;
    const menu = basePubMenu(pub.id, rows).filter((drink) => drink.servingSize && drink.servingSize.toLowerCase() !== "unknown");
    const pint = beerPintFor(beerMenuPints(menu), brand);
    // The shared menu reader retains each pub's currency in its legacy priceGbp field.
    if (pint?.publisher && pint.observedAt) prices.push([pub.id, Math.round(pint.priceGbp * 100)]);
  }
  return prices;
}
