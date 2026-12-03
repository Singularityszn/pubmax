import "server-only";

import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBaseReviewedPriceKey } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY, bundlePricesForCategory } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";

export async function readHarvestOverlayPrices(venueId: string) {
  const isBase = isUkBaseId(venueId);
  const [direct, lookup] = await Promise.all([
    ukPriceBundleRowsFor(venueId),
    isBase ? lookupUkBasePub(venueId) : null,
  ]);
  const rows = [...direct.rows];
  if (lookup?.status === "ready" && direct.status !== "unavailable") {
    const { pub } = lookup;
    const reviewedId = ukBaseReviewedPriceKey(pub.sourceName ?? pub.name, pub.address, pub.lat, pub.lng);
    const [owner, reviewed] = await Promise.all([
      pub.curatedVenueId ? ukPriceBundleRowsFor(pub.curatedVenueId) : null,
      reviewedId ? ukPriceBundleRowsFor(reviewedId) : null,
    ]);
    rows.push(...(owner?.rows ?? []), ...(reviewed?.rows.filter((row) => row.lane === "drink-price-update") ?? []));
  }
  const listedPrice = (isBase ? currentBaseListedPint(rows) : null)
    ?? bundlePricesForCategory(direct.rows, BUNDLE_DEFAULT_CATEGORY).listed;
  const updates = isBase ? namedBundleMenuUpdates(rows).map((update) => ({ ...update, venueKey: venueId })) : [];
  const drinkMenu = applyDrinkPriceUpdatesToMenu(venueId, [], updates);
  return {
    listedPriceStatus: direct.status,
    ...(listedPrice ? { listedPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}
