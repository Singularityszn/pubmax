import "server-only";

import { stockLineKey, type StockLine } from "@/lib/pubStock";
import type { Tab } from "@/lib/pubTabs";
import { tabStockLineKey } from "@/lib/pubTabsStore";
import { pubTillStore } from "@/lib/pubTillStore";

type Round = { field: string; quantity: number; products: Map<string, number> };

/**
 * Replay only what the cellar actually booked. Round positions come from 0347.
 * A put-back or a later sale at the same position ends the older round.
 * A count can suppress the put-back, so both signals matter. Each round
 * covers the same positions across all ingredients and split movements.
 */
export async function bookedPours(tabs: Tab[], stock: StockLine[]) {
  const rounds = new Map<string, Round>();
  if (!tabs.length || !stock.length) return rounds;
  const lines = new Map(stock.map((line) => [line.id, stockLineKey(line.name, line.pack)]));
  const moves = await pubTillStore().pours([...lines.keys()], tabs.map((tab) => tab.id));
  if (moves.length > 10_000) throw new Error("Too many pours for one day");
  const current = new Map<string, { field: string; quantity: number }>();
  for (const tab of tabs) for (const line of tab.lines) {
    const key = `${tab.id}:${tabStockLineKey(line)}`;
    current.set(key, { field: line.field, quantity: (current.get(key)?.quantity ?? 0) + line.quantity });
  }
  const kept = new Map<string, number>();
  for (const { id, key, micro } of moves) {
    const [, tab, price, place, attempt] = key.split(":");
    const row = `${tab}:${price}`;
    const line = current.get(row);
    if (!line) continue;
    const limit = kept.get(row) ?? line.quantity;
    if (micro > 0) {
      kept.set(row, Math.min(limit, Number(place)));
      continue;
    }
    const [first, last] = place!.split("-").map(Number) as [number, number];
    const roundKey = `${row}:${place}:${attempt!.split(".")[0]}`;
    let round = rounds.get(roundKey);
    if (!round) {
      const through = Math.min(last, limit);
      if (through < first) continue;
      round = { field: line.field, quantity: through - first + 1, products: new Map() };
      rounds.set(roundKey, round);
      kept.set(row, first - 1);
    }
    const product = lines.get(id)!;
    const taken = -micro * round.quantity / (last - first + 1);
    round.products.set(product, (round.products.get(product) ?? 0) + taken);
  }
  return rounds;
}
