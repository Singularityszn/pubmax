import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

export type ListedMapDrinkCoverageRow = { venueId: string; category: "coffee" | "alcohol-free"; observedAt: string };

/** A compact listing index keeps menu claims separate from drinker confirmation. */
export function listedMapDrinkCoverageRows(rows: readonly UkPriceBundleRow[], now = Date.now()): ListedMapDrinkCoverageRow[] {
  const byPubAndCategory = new Map<string, ListedMapDrinkCoverageRow>();
  const eligible = rows.filter((row) => row.category === "coffee" || row.category === "alcohol-free");
  for (const row of namedBundleMenuUpdates(eligible, now)) {
    const key = `${row.venueKey}:${row.category}`;
    const held = byPubAndCategory.get(key);
    if (!held || row.observedAt > held.observedAt) {
      byPubAndCategory.set(key, { venueId: row.venueKey, category: row.category as ListedMapDrinkCoverageRow["category"], observedAt: row.observedAt });
    }
  }
  return [...byPubAndCategory.values()];
}

export function loadedListedDrinkCoverage(raw: unknown, venueIds: readonly string[], category: string): { count: number } {
  if (!Array.isArray(raw)) throw new Error("Listed coverage is not an array");
  const loaded = new Set(venueIds);
  const pubs = new Set<string>();
  for (const value of raw) {
    if (!value || typeof value.venueId !== "string" || typeof value.observedAt !== "string" || !["coffee", "alcohol-free"].includes(value.category)) throw new Error("Invalid listed coverage row");
    if (value.category !== category || !loaded.has(value.venueId)) continue;
    pubs.add(value.venueId);
  }
  return { count: pubs.size };
}
