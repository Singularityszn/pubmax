import "server-only";

import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isExtraBaseId, isIrelandBaseId, isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { newestMenuBeerPrices } from "@/lib/newestBeerPrice";

export async function readHarvestOverlayPrices(venueId: string) {
  const isBase = isUkBaseId(venueId);
  const isIreland = isIrelandBaseId(venueId);
  const usesExtraBundle = isIreland || isExtraBaseId(venueId);
  const [bundle, irish, lookup] = await Promise.all([
    usesExtraBundle ? null : ukPriceBundleReader(),
    usesExtraBundle ? iePriceBundleReader() : null,
    isBase ? lookupUkBasePub(venueId) : null,
  ]);
  const source = usesExtraBundle ? irish! : bundle!;
  const direct = source.rowsFor(venueId);
  const rows = lookup?.status === "ready"
    ? usesExtraBundle
      ? ukBasePriceRows({ ...lookup.pub, sourceName: lookup.pub.sourceName ?? lookup.pub.name }, source.rowsFor)
      : ukBasePriceRows({ ...lookup.pub, sourceName: lookup.pub.unnamed ? "" : lookup.pub.sourceName ?? lookup.pub.name }, source.rowsFor)
    : direct;
  const listedPrice = isBase
    ? currentBaseListedPint(rows)
    : runtimeBundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const updates = isBase ? venueDisplayMenuUpdates(rows) : [];
  const drinkMenu = newestMenuBeerPrices(applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey)));
  return {
    listedPriceStatus: lookup?.status === "unavailable" ? "unavailable" as const : source.status,
    ...(listedPrice ? { listedPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}
