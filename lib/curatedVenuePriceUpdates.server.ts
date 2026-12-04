import "server-only";

import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { lookupUkBasePubForCurated } from "@/lib/ukBaseIndex";
import { ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

export async function curatedVenuePriceUpdatesFor(keys: readonly string[], venueId: string) {
  const updates = await venuePriceUpdatesFor(keys);
  if (!updates || !keys[0]) return updates;
  const lookup = await lookupUkBasePubForCurated(venueId);
  if (lookup.status === "unavailable") return null;
  if (lookup.status !== "ready") return updates;
  const bundle = await ukPriceBundleRowsByVenue();
  if (bundle.status === "unavailable") return null;
  const pub = lookup.pub;
  const rows = ukBasePriceRows({ ...pub, sourceName: pub.unnamed ? "" : pub.sourceName ?? pub.name }, (id) => bundle.byVenue.get(id) ?? []);
  updates.drink.push(...namedBundleMenuUpdates(rows.filter((row) => row.lane === "drink-price-update").map((row) => ({ ...row, venueId: keys[0]! }))));
  return updates;
}
