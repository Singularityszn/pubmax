import "server-only";

import { stockLineKey, type StockLine } from "@/lib/pubStock";
import type { Tab } from "@/lib/pubTabs";
import { tabStockLineKey } from "@/lib/pubTabsStore";
import { pubTillStore } from "@/lib/pubTillStore";

type Round = { tabId: string; field: string; quantity: number; products: Map<string, number> };

/**
 * Replay only what the cellar actually booked. Round positions come from 0347.
 * A put-back or a later sale at the same position ends the older round.
 * A count can suppress the put-back, so both signals matter. Each round
 * covers the same positions across all ingredients and split movements.
 */
export async function bookedPours(tabs: Tab[], stock: StockLine[]) {
  const rounds = new Map<string, Round>();
  const uncertain = new Set<string>();
  if (!tabs.length || !stock.length) return { rounds, uncertain };
  const lines = new Map(stock.map((line) => [line.id, stockLineKey(line.name, line.pack)]));
  const moves = await pubTillStore().pours([...lines.keys()], tabs.map((tab) => tab.id));
  if (moves.length > 10_000) throw new Error("Too many pours for one day");
  const current = new Map<string, { field: string; quantity: number }>();
  for (const tab of tabs) for (const line of tab.lines) {
    const key = `${tab.id}:${tabStockLineKey(line)}`;
    current.set(key, { field: line.field, quantity: (current.get(key)?.quantity ?? 0) + line.quantity });
  }
  const kept = new Map<string, number>();
  const edits = new Map<string, Set<string>>();
  for (const { id, key, micro } of moves) {
    const [, tab, price, place, attempt] = key.split(":");
    const edit = attempt!.split(".")[0]!;
    const seen = edits.get(tab!) ?? new Set<string>();
    edits.set(tab!, seen.add(edit));
    const row = `${tab}:${price}`;
    const line = current.get(row);
    if (!line) continue;
    const limit = kept.get(row) ?? line.quantity;
    if (micro > 0) {
      kept.set(row, Math.min(limit, Number(place)));
      continue;
    }
    const [first, last] = place!.split("-").map(Number) as [number, number];
    const roundKey = `${row}:${place}:${edit}`;
    let round = rounds.get(roundKey);
    if (!round) {
      const through = Math.min(last, limit);
      if (through < first) continue;
      round = { tabId: tab!, field: line.field, quantity: through - first + 1, products: new Map() };
      rounds.set(roundKey, round);
      kept.set(row, first - 1);
    }
    const product = lines.get(id)!;
    const taken = -micro * round.quantity / (last - first + 1);
    round.products.set(product, (round.products.get(product) ?? 0) + taken);
  }
  // Closing takes one revision. Two other edits with no stock evidence
  // could have removed and replaced a pour in the same position.
  const hiddenChanges = new Set(tabs.filter((tab) => tab.revision - 1 - (edits.get(tab.id)?.size ?? 0) >= 2).map((tab) => tab.id));
  for (const round of rounds.values()) if (hiddenChanges.has(round.tabId)) uncertain.add(round.field);
  return { rounds, uncertain };
}
