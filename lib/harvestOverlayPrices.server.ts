import "server-only";

import { heldPubPrices, withPubSentRows, type SentPrice } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isIrelandBaseId, isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { newestMenuBeerPrices } from "@/lib/newestBeerPrice";

export async function readHarvestOverlayPrices(venueId: string, approved?: readonly SentPrice[]) {
  const isBase = isUkBaseId(venueId);
  const isIreland = isIrelandBaseId(venueId);
  const [bundle, irish, lookup] = await Promise.all([
    isIreland ? null : ukPriceBundleReader(),
    isIreland ? iePriceBundleReader() : null,
    isBase ? lookupUkBasePub(venueId) : null,
  ]);
  const source = isIreland ? irish! : bundle!;
  const direct = source.rowsFor(venueId);
  const listed = lookup?.status === "ready"
    ? ukBasePriceRows({ ...lookup.pub, sourceName: lookup.pub.unnamed ? "" : lookup.pub.sourceName ?? lookup.pub.name }, source.rowsFor)
    : direct;
  const rows = lookup?.status === "ready"
    ? withPubSentRows(lookup.pub, listed, approved ?? await heldPubPrices(venueId))
    : listed;
  const listedPrice = isBase
    ? currentBaseListedPint(rows)
    : runtimeBundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const drinkMenu = isBase ? basePubMenu(venueId, rows) : [];
  return {
    listedPriceStatus: lookup?.status === "unavailable" ? "unavailable" as const : source.status,
    ...(listedPrice ? { listedPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}

export function basePubMenu(venueId: string, rows: readonly UkPriceBundleRow[]) {
  const updates = venueDisplayMenuUpdates(rows);
  return newestMenuBeerPrices(applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey)));
}
