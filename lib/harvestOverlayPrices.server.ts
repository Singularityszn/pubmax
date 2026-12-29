import "server-only";

import { heldPubPrices, withPubSentRows, type SentPrice } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { currentIrishMenuRows } from "@/lib/iePriceRow";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isIrelandBaseId, isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { newestMenuBeerPrices } from "@/lib/newestBeerPrice";

/** The rows we list for a pub: a map pin's own, and those of the venue and reviewed menu it is joined to. */
export async function listedPubRows(venueId: string) {
  const isIreland = isIrelandBaseId(venueId);
  const [source, lookup] = await Promise.all([
    isIreland ? iePriceBundleReader() : ukPriceBundleReader(),
    isUkBaseId(venueId) ? lookupUkBasePub(venueId) : null,
  ]);
  const direct = source.rowsFor(venueId);
  const pub = lookup?.status === "ready" ? lookup.pub : null;
  const rows = pub
    ? ukBasePriceRows({ ...pub, sourceName: pub.unnamed ? "" : pub.sourceName ?? pub.name }, source.rowsFor)
    : direct;
  return { status: lookup?.status === "unavailable" ? "unavailable" as const : source.status, direct, rows, pub };
}

export async function readHarvestOverlayPrices(venueId: string, approved?: readonly SentPrice[]) {
  const isBase = isUkBaseId(venueId);
  const { status, direct, rows: listed, pub } = await listedPubRows(venueId);
  const rows = pub ? withPubSentRows(pub, listed, approved ?? await heldPubPrices(venueId)) : listed;
  const listedPrice = isBase
    ? currentBaseListedPint(rows)
    : runtimeBundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const drinkMenu = isBase ? basePubMenu(venueId, rows) : [];
  // The selected price can be valid even when its publisher has no displayable menu.
  const sheetPrice = listedPrice?.assumedPint ? { ...listedPrice, servingSize: "Pint (assumed)" } : listedPrice;
  return {
    listedPriceStatus: status,
    ...(sheetPrice ? { listedPrice: sheetPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}

export function basePubMenu(venueId: string, rows: readonly UkPriceBundleRow[]) {
  const updates = venueDisplayMenuUpdates(currentIrishMenuRows(rows));
  return newestMenuBeerPrices(applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey)));
}
