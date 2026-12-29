import "server-only";

import type { Tab } from "@/lib/pubTabs";
import { pubTillStore } from "@/lib/pubTillStore";
import { tabStockLineKey } from "@/lib/tabPourEvidence.server";

type Round = { field: string; quantity: number; products: Map<string, number> };

/** Only the servings still on the tab count. A missing round predates
 * recording. It might already have moved stock, so never deduct it again. */
export async function bookedPours(tabs: Tab[]) {
  const rounds: Round[] = [];
  const legacy = new Map<string, number>();
  if (!tabs.length) return { rounds, legacy };
  const lines = new Map<string, { field: string; quantity: number }>();
  for (const tab of tabs) for (const line of tab.lines) {
    const key = `${tab.id}:${tabStockLineKey(line)}`;
    lines.set(key, { field: line.field, quantity: (lines.get(key)?.quantity ?? 0) + line.quantity });
  }
  const records = await pubTillStore().pours(tabs.map((tab) => tab.id));
  if (records.length > 10_000) throw new Error("Too many rounds for one day");
  for (const { key, quantity, products } of records) {
    const [, tab, price, place] = key.split(":");
    const line = lines.get(`${tab}:${price}`);
    const [first, last] = place!.split("-").map(Number) as [number, number];
    const original = last - first + 1;
    if (!line || !Number.isInteger(quantity) || quantity < 1 || quantity > line.quantity || quantity > original) {
      throw new Error("Cannot match a pour to its tab");
    }
    line.quantity -= quantity;
    const used = new Map<string, number>();
    for (const [product, micro] of Object.entries(products)) {
      used.set(product, Math.round(micro / original * quantity));
    }
    if (used.size) rounds.push({ field: line.field, quantity, products: used });
  }
  for (const { field, quantity } of lines.values()) {
    if (quantity) legacy.set(field, (legacy.get(field) ?? 0) + quantity);
  }
  return { rounds, legacy };
}
