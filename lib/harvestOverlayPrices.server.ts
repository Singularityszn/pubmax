import "server-only";

import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { newestMenuBeerPrices } from "@/lib/newestBeerPrice";

export async function readHarvestOverlayPrices(venueId: string) {
  const isBase = isUkBaseId(venueId);
  const [bundle, lookup] = await Promise.all([
    ukPriceBundleReader(),
    isBase ? lookupUkBasePub(venueId) : null,
  ]);
  const direct = bundle.rowsFor(venueId);
  const rows = lookup?.status === "ready"
    ? ukBasePriceRows({ ...lookup.pub, sourceName: lookup.pub.unnamed ? "" : lookup.pub.sourceName ?? lookup.pub.name }, bundle.rowsFor)
    : direct;
  const listedPrice = isBase
    ? currentBaseListedPint(rows)
    : runtimeBundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const updates = isBase ? venueDisplayMenuUpdates(rows) : [];
  const drinkMenu = newestMenuBeerPrices(applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey)));
  return {
    listedPriceStatus: lookup?.status === "unavailable" ? "unavailable" as const : bundle.status,
    ...(listedPrice ? { listedPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}
