import "server-only";

import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import reviewedKeys from "@/public/data/uk_base/curated-reviewed-keys.json";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

export async function curatedVenuePriceUpdatesFor(keys: readonly string[], venueId: string) {
  const updates = await venuePriceUpdatesFor(keys);
  if (!updates || !keys[0]) return updates;
  const rowKeys: readonly string[] = (reviewedKeys as Record<string, string[]>)[venueId] ?? [];
  if (!rowKeys.length) return updates;
  const bundle = await ukPriceBundleRowsByVenue();
  if (bundle.status === "unavailable") return null;
  const rows = rowKeys.flatMap((id) => bundle.byVenue.get(id) ?? []);
  updates.drink.push(...namedBundleMenuUpdates(rows.filter((row) => row.lane === "drink-price-update").map((row) => ({ ...row, venueId: keys[0]! }))));
  return updates;
}
