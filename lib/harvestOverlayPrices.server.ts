import "server-only";

import { heldPubPrices, withPubSentRows, type SentPrice } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { isIrelandBaseId, isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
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
  // A club menu cannot inherit alternate pub keys or approved pint reports.
  const club = reviewedBaseClub(venueId);
  if (club && (lookup?.status !== "ready" || lookup.pub.kind !== "club" || lookup.pub.id !== venueId)) {
    return { listedPriceStatus: "unavailable" as const };
  }
  const listed = !club && lookup?.status === "ready"
    ? ukBasePriceRows({ ...lookup.pub, sourceName: lookup.pub.unnamed ? "" : lookup.pub.sourceName ?? lookup.pub.name }, source.rowsFor)
    : direct;
  const rows = !club && lookup?.status === "ready"
    ? withPubSentRows(lookup.pub, listed, approved ?? await heldPubPrices(venueId))
    : listed;
  const listedPrice = club ? null : isBase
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
