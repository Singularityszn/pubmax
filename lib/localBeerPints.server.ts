import "server-only";

import { beerMenuPints, beerPintFor } from "@/lib/beerPagePints";
import type { DrinkBrand } from "@/lib/drinkBrands";
import { findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { localBeerBounds, localBeerCell } from "@/lib/localBeerCell";
import { printedIrishPintName } from "@/lib/newestBeerPrice";
import { isPrintedPintSize } from "@/lib/priceRowEligibility.mjs";
import { runtimePintBundleRows } from "@/lib/runtimeBundlePrices";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { isIrelandBaseId } from "@/lib/ukBasePubs";
import { ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

/** Apply the Irish pin's serving and price checks before the menu chooses the newest eligible reading. */
export function localMenuPint(venueId: string, rows: readonly UkPriceBundleRow[], brand: DrinkBrand) {
  const irish = isIrelandBaseId(venueId);
  const eligible = irish ? runtimePintBundleRows(rows) : rows;
  return beerPintFor(beerMenuPints(basePubMenu(venueId, eligible), venueId), brand);
}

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

  const pints: [pubId: string, minorUnits: number][] = [];
  const servings: [string, string][] = [];
  const labels: [string, string][] = [];
  for (const pub of pubs) {
    const source = pub.currency === "EUR" ? irish : uk;
    if (!source) continue;
    const rows = ukBasePriceRows({ ...pub, sourceName: pub.sourceName ?? pub.name }, source.rowsFor);
    if (!rows.length) continue;
    const pint = localMenuPint(pub.id, rows, brand);
    // The shared menu reader retains each pub's currency in its legacy priceGbp field.
    // Irish menus can carry an undated public price. The menu and the pin already show it.
    if (!pint?.publisher || (!pint.observedAt && pub.currency !== "EUR")) continue;
    pints.push([pub.id, Math.round(pint.priceGbp * 100)]);
    // The search may use an alias. Show the name on the Irish menu next to its actual price.
    if (pub.currency === "EUR") {
      const name = printedIrishPintName(pint.name);
      if (name && name.toLowerCase() !== brand.label.toLowerCase()) labels.push([pub.id, name]);
    }
    if (pint.assumedPint) servings.push([pub.id, "Pint (assumed)"]);
    else if (pint.servingSize && isPrintedPintSize(pint.servingSize) && pint.servingSize.toLowerCase() !== "pint") {
      servings.push([pub.id, pint.servingSize]);
    }
  }
  return { pints, ...(servings.length ? { servings } : {}), ...(labels.length ? { labels } : {}) };
}
