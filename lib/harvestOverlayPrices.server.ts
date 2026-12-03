import "server-only";

import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY, bundlePricesForCategory } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";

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
  const listedPrice = (isBase ? currentBaseListedPint(rows) : null)
    ?? bundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const updates = isBase ? namedBundleMenuUpdates(rows).map((update) => ({ ...update, venueKey: venueId })) : [];
  const drinkMenu = applyDrinkPriceUpdatesToMenu(venueId, [], updates);
  return {
    listedPriceStatus: lookup?.status === "unavailable" ? "unavailable" as const : bundle.status,
    ...(listedPrice ? { listedPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}
