import "server-only";

import { packsPoured } from "@/lib/pubCosts";
import type { Tab } from "@/lib/pubTabs";
import { pubTillStore } from "@/lib/pubTillStore";
import { tabStockLineKey } from "@/lib/tabPourEvidence.server";

type Round = { field: string; quantity: number; missing: Map<string, number>; products: Map<string, number> };

/** Only the servings still on the tab count. A missing round predates
 * recording. It might already have moved stock, so never deduct it again. */
export async function bookedPours(tabs: Tab[]) {
  const rounds: Round[] = [];
  const gaps = new Map<string, Map<string, Map<number, number>>>();
  const legacy = new Map<string, number>();
  if (!tabs.length) return { rounds, legacy, gaps };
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
    const used = new Map<string, number>();
    for (const [product, micro] of Object.entries(products)) {
      used.set(product, Math.round(micro / original * quantity));
    }
    const missing = new Map<string, number>();
    for (const product of expected) {
      if (used.has(product)) continue;
      const field = gaps.get(line.field) ?? new Map<string, Map<number, number>>();
      const measures = field.get(product) ?? new Map<number, number>();
      // A round may have booked only one of its ingredients. Use the spec
      // saved with it for the others, even if the drink is now a direct link.
      const ml = recipeMl?.[product];
      const packs = ml ? packsPoured({ parts: [{ productKey: product, ml }] })[0]?.packs : undefined;
      const recorded = (intended?.[product] ?? 0) / original;
      const exact = (packs ?? 0) * 1e7;
      // Recover the unrounded recipe share only if it agrees with the
      // original serving. A changed recipe cannot override recorded stock.
      const serving = !recorded || Math.round(exact) === recorded ? exact : recorded;
      missing.set(product, serving);
      measures.set(serving, (measures.get(serving) ?? 0) + quantity);
      field.set(product, measures);
      gaps.set(line.field, field);
    }
    rounds.push({ field: line.field, quantity, missing, products: used });
  }
  for (const { field, quantity } of lines.values()) {
    if (quantity) legacy.set(field, (legacy.get(field) ?? 0) + quantity);
  }
  return { rounds, legacy, gaps };
}
