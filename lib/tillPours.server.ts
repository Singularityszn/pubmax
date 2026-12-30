import "server-only";

import { servingFromField, SPIRIT_MEASURES_ML } from "@/lib/packMaths";
import { packsPoured } from "@/lib/pubCosts";
import type { Tab } from "@/lib/pubTabs";
import { pubTillStore } from "@/lib/pubTillStore";
import { tabStockLineKey } from "@/lib/tabPourEvidence.server";
import { MICRO_PER_PACK, TillAmount, ZERO } from "@/lib/tillAmount.server";

type Round = { field: string; quantity: number; missing: Map<string, string>; products: Map<string, TillAmount> };
export type MissingPours = Map<string, { size: TillAmount; count: number }>;

// Both the rounded serving times the count and the rounded total have been
// recorded. Only recover an exact fraction if the original batch agrees.
function originalSize(field: string, product: string, ml: number | undefined, intended: number | undefined, count: number) {
  // For a direct link the tab names the serving. A single or double also
  // needs the original stock amount to distinguish the pub's spirit measure.
  const shares = ml ? packsPoured({ parts: [{ productKey: product, ml }] })
    : intended ? SPIRIT_MEASURES_ML.flatMap(measure =>
      packsPoured({ parts: null, productKey: product, serving: servingFromField(field, measure) })) : [];
  for (const share of shares) {
    const size = new TillAmount(share.poured, share.capacity);
    const micro = size.times(MICRO_PER_PACK);
    if (!intended || micro.rounded * count === intended || micro.times(count).rounded === intended) return size;
  }
  return intended ? new TillAmount(intended, count * MICRO_PER_PACK) : ZERO;
}

/** Only the servings still on the tab count. A missing round predates
 * recording. It might already have moved stock, so never deduct it again. */
export async function bookedPours(tabs: Tab[]) {
  const rounds: Round[] = [];
  const gaps = new Map<string, Map<string, MissingPours>>();
  const legacy = new Map<string, number>();
  const debited = new Map<string, number>();
  if (!tabs.length) return { rounds, legacy, gaps, debited };
  const lines = new Map<string, { field: string; quantity: number }>();
  for (const tab of tabs) for (const line of tab.lines) {
    const key = `${tab.id}:${tabStockLineKey(line)}`;
    lines.set(key, { field: line.field, quantity: (lines.get(key)?.quantity ?? 0) + line.quantity });
  }
  const records = await pubTillStore().pours(tabs.map((tab) => tab.id));
  if (records.length > 10_000) throw new Error("Too many rounds for one day");
  for (const { key, quantity, expected, recipeMl, intended, products } of records) {
    const [, tab, price, place] = key.split(":");
    const line = lines.get(`${tab}:${price}`);
    const [first, last] = place!.split("-").map(Number) as [number, number];
    const original = last - first + 1;
    if (!line || !Number.isInteger(quantity) || quantity < 1 || quantity > line.quantity || quantity > original) {
      throw new Error("Cannot match a pour to its tab");
    }
    // A writer without a recipe snapshot cannot establish what was missing.
    if (!expected) continue;
    line.quantity -= quantity;
    const used = new Map<string, TillAmount>();
    for (const [product, micro] of Object.entries(products)) {
      debited.set(product, (debited.get(product) ?? 0) + Math.round(micro * quantity / original));
      used.set(product, originalSize(line.field, product, recipeMl?.[product], micro, original).times(quantity));
    }
    const missing = new Map<string, string>();
    for (const product of expected) {
      if (used.has(product)) continue;
      const field = gaps.get(line.field) ?? new Map<string, MissingPours>();
      const measures: MissingPours = field.get(product) ?? new Map();
      const size = originalSize(line.field, product, recipeMl?.[product], intended?.[product], original);
      missing.set(product, size.key);
      measures.set(size.key, { size, count: (measures.get(size.key)?.count ?? 0) + quantity });
      field.set(product, measures);
      gaps.set(line.field, field);
    }
    rounds.push({ field: line.field, quantity, missing, products: used });
  }
  for (const { field, quantity } of lines.values()) {
    if (quantity) legacy.set(field, (legacy.get(field) ?? 0) + quantity);
  }
  return { rounds, legacy, gaps, debited };
}
